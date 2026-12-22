import { prisma } from "@/lib/server/db";
import { accessibleMeetingIds } from "@/lib/server/ai/memory/retrieval";
import { normalizeEmail, type IdentityKind, type IdentityLabel } from "./model";

/**
 * Unified contact profile (Phase 8, Parts 4, 8–9).
 *
 * A profile never copies canonical records — every section is computed live
 * from authorized sources scoped by userId (ownership) and the meeting access
 * ladder, so revoked access or deleted sources disappear automatically.
 */

export interface ContactProfile {
  contact: {
    id: string;
    name: string;
    emailAddress: string;
    title: string | null;
    organization: string | null;
    phone: string | null;
    location: string | null;
    avatarToken: string;
    isStarred: boolean;
    archived: boolean;
    source: string;
    notes: string | null;
    lastInteractionAt: string | null;
    createdAt: string;
  };
  identities: {
    id: string;
    kind: IdentityKind;
    value: string;
    label: IdentityLabel;
    source: string;
    isPrimary: boolean;
    lastSeenAt: string | null;
  }[];
  affiliations: {
    id: string;
    organizationId: string;
    organizationName: string;
    title: string;
    startDate: string | null;
    endDate: string | null;
    isPrimary: boolean;
    notes: string;
  }[];
  tags: { id: string; label: string; colorToken: string }[];
  notes: {
    id: string;
    body: string;
    visibility: "private" | "shared";
    pinned: boolean;
    createdAt: string;
    updatedAt: string;
  }[];
  stats: {
    meetingsTogether: number;
    conversations: number;
    openCommitments: number;
  };
  nextMeeting: { meetingRecordId: string | null; title: string; startUtc: string } | null;
  lastInteraction: { kind: string; at: string; title: string } | null;
  continuity: {
    lastInteractionDaysAgo: number | null;
    hasUpcomingMeeting: boolean;
    openFollowUps: number;
  };
}

export async function getContactProfile(
  user: { id: string; email: string },
  contactId: string,
): Promise<ContactProfile | null> {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId: user.id },
    include: {
      identities: { orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }] },
      affiliations: { include: { organization: true }, orderBy: [{ endDate: "asc" }, { isPrimary: "desc" }] },
      tagAssignments: { include: { tag: true } },
      contactNotes: { orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }] },
    },
  });
  if (!contact) return null;

  const emails = contact.identities
    .filter((i) => i.kind === "email")
    .map((i) => i.value);
  if (!emails.includes(normalizeEmail(contact.emailAddress))) {
    emails.unshift(normalizeEmail(contact.emailAddress));
  }
  const now = new Date();

  // Meetings together: own records + foreign ones the user can access, where
  // the contact appears via calendar participant, invitation or member email.
  const scope = await accessibleMeetingIds(user);
  const allIds = [...scope.ownIds, ...scope.foreign.keys()];
  const meetingsWithEmail = allIds.length
    ? await prisma.meetingRecord.findMany({
        where: {
          id: { in: allIds },
          OR: [
            { calendarEvent: { participants: { some: { emailAddress: { in: emails } } } } },
            { invitations: { some: { email: { in: emails } } } },
          ],
        },
        select: { id: true, title: true, scheduledStartUtc: true, status: true, room: { select: { participants: { where: { userId: { not: null } }, select: { user: { select: { email: true } } } } } } },
        take: 100,
        orderBy: { scheduledStartUtc: "desc" },
      })
    : [];
  // Room participants whose authenticated user email matches an identity.
  const roomMatches = allIds.length
    ? await prisma.meetingParticipant.findMany({
        where: {
          meetingRoom: { meetingRecordId: { in: allIds } },
          userId: { not: null },
          user: { email: { in: emails } },
        },
        select: { meetingRoom: { select: { meetingRecordId: true } } },
      })
    : [];
  const meetingIds = new Set<string>([
    ...meetingsWithEmail.map((m) => m.id),
    ...roomMatches.map((r) => r.meetingRoom.meetingRecordId),
  ]);

  // Conversations: user's threads with any message participant identity.
  const conversations = await prisma.conversation.count({
    where: { userId: user.id, messages: { some: { participants: { some: { emailAddress: { in: emails } } } } } },
  });

  // Open commitments (their actions in accessible meetings + follow-ups).
  const openActions = await prisma.meetingAction.count({
    where: {
      meetingRecordId: { in: [...meetingIds] },
      status: { in: ["proposed", "assigned", "accepted", "blocked"] },
      OR: [{ ownerName: { equals: contact.name } }, { ownerName: { in: emails } }],
    },
  });
  const openFollowUps = await prisma.followUp.count({
    where: { userId: user.id, contactId: contact.id, status: { in: ["open", "snoozed"] } },
  });

  // Next meeting together (own calendar events with this contact).
  const nextParticipation = await prisma.eventParticipant.findFirst({
    where: {
      OR: [{ contactId: contact.id }, { emailAddress: { in: emails } }],
      event: { ownerUserId: user.id, deletedAt: null, status: "confirmed", startUtc: { gte: now } },
    },
    orderBy: { event: { startUtc: "asc" } },
    select: { event: { select: { id: true, title: true, startUtc: true, meetingRecord: { select: { id: true } } } } },
  });

  // Last interaction: newest of email / event / meeting involving them.
  const [lastMessage, lastEvent] = await Promise.all([
    prisma.message.findFirst({
      where: { conversation: { userId: user.id }, participants: { some: { emailAddress: { in: emails } } } },
      orderBy: { sentAt: "desc" },
      select: { sentAt: true, conversation: { select: { subject: true } } },
    }),
    prisma.eventParticipant.findFirst({
      where: {
        OR: [{ contactId: contact.id }, { emailAddress: { in: emails } }],
        event: { ownerUserId: user.id, deletedAt: null, startUtc: { lte: now } },
      },
      orderBy: { event: { startUtc: "desc" } },
      select: { event: { select: { title: true, startUtc: true } } },
    }),
  ]);
  const lastInteractionCandidates: { kind: string; at: Date; title: string }[] = [];
  if (contact.lastInteractionAt) lastInteractionCandidates.push({ kind: "recorded", at: contact.lastInteractionAt, title: "" });
  if (lastMessage) lastInteractionCandidates.push({ kind: "email", at: lastMessage.sentAt, title: lastMessage.conversation.subject });
  if (lastEvent) lastInteractionCandidates.push({ kind: "event", at: lastEvent.event.startUtc, title: lastEvent.event.title });
  lastInteractionCandidates.sort((a, b) => b.at.getTime() - a.at.getTime());
  const lastInteraction = lastInteractionCandidates[0]
    ? { ...lastInteractionCandidates[0], at: lastInteractionCandidates[0].at.toISOString() }
    : null;

  const daysAgo = lastInteraction
    ? Math.floor((now.getTime() - new Date(lastInteraction.at).getTime()) / 86_400_000)
    : null;

  return {
    contact: {
      id: contact.id,
      name: contact.name,
      emailAddress: contact.emailAddress,
      title: contact.title || null,
      organization: contact.affiliations.find((a) => a.endDate === null && a.isPrimary)?.organization.name ?? contact.organization ?? null,
      phone: contact.phone || null,
      location: contact.location || null,
      avatarToken: contact.avatarToken,
      isStarred: contact.isStarred,
      archived: contact.archivedAt != null,
      source: contact.source,
      notes: contact.notes || null,
      lastInteractionAt: contact.lastInteractionAt?.toISOString() ?? null,
      createdAt: contact.createdAt.toISOString(),
    },
    identities: contact.identities.map((i) => ({
      id: i.id,
      kind: i.kind as IdentityKind,
      value: i.value,
      label: i.label as IdentityLabel,
      source: i.source,
      isPrimary: i.isPrimary,
      lastSeenAt: i.lastSeenAt?.toISOString() ?? null,
    })),
    affiliations: contact.affiliations.map((a) => ({
      id: a.id,
      organizationId: a.organizationId,
      organizationName: a.organization.name,
      title: a.title,
      startDate: a.startDate?.toISOString() ?? null,
      endDate: a.endDate?.toISOString() ?? null,
      isPrimary: a.isPrimary,
      notes: a.notes,
    })),
    tags: contact.tagAssignments
      .map((a) => ({ id: a.tag.id, label: a.tag.label, colorToken: a.tag.colorToken }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    notes: contact.contactNotes.map((n) => ({
      id: n.id,
      body: n.body,
      visibility: n.visibility as "private" | "shared",
      pinned: n.pinned,
      createdAt: n.createdAt.toISOString(),
      updatedAt: n.updatedAt.toISOString(),
    })),
    stats: {
      meetingsTogether: meetingIds.size,
      conversations,
      openCommitments: openActions + openFollowUps,
    },
    nextMeeting: nextParticipation
      ? {
          meetingRecordId: nextParticipation.event.meetingRecord?.id ?? null,
          title: nextParticipation.event.title,
          startUtc: nextParticipation.event.startUtc.toISOString(),
        }
      : null,
    lastInteraction,
    continuity: {
      lastInteractionDaysAgo: daysAgo,
      hasUpcomingMeeting: nextParticipation != null,
      openFollowUps,
    },
  };
}

/* ─── Meetings section (Part 9) ──────────────────────────────────────────── */

export interface ContactMeetingEntry {
  meetingRecordId: string | null;
  title: string;
  whenUtc: string | null;
  status: string;
  meetingKind: string;
  seriesTitle: string | null;
  purpose: string;
  decisionCount: number;
  actionCount: number;
  hasOutcome: boolean;
  role: string | null;
}

export async function getContactMeetings(
  user: { id: string; email: string },
  contactId: string,
): Promise<ContactMeetingEntry[]> {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId: user.id },
    include: { identities: { where: { kind: "email" } } },
  });
  if (!contact) return [];
  const emails = [normalizeEmail(contact.emailAddress), ...contact.identities.map((i) => i.value)];

  const scope = await accessibleMeetingIds(user);
  const allIds = [...scope.ownIds, ...scope.foreign.keys()];
  if (!allIds.length) return [];

  const records = await prisma.meetingRecord.findMany({
    where: {
      id: { in: allIds },
      OR: [
        { calendarEvent: { participants: { some: { emailAddress: { in: emails } } } } },
        { invitations: { some: { email: { in: emails } } } },
      ],
    },
    include: {
      series: { select: { title: true } },
      outcome: { select: { id: true } },
      _count: { select: { decisions: true, actions: true } },
      calendarEvent: { select: { participants: { where: { emailAddress: { in: emails } }, select: { role: true } } } },
      room: { select: { participants: { where: { userId: { not: null } }, select: { user: { select: { email: true } }, role: true } } } },
    },
    orderBy: { scheduledStartUtc: "desc" },
    take: 50,
  });

  const roomMatch = await prisma.meetingParticipant.findMany({
    where: {
      meetingRoom: { meetingRecordId: { in: allIds } },
      userId: { not: null },
      user: { email: { in: emails } },
    },
    select: { meetingRoom: { select: { meetingRecordId: true } }, role: true },
  });
  const roleByMeeting = new Map(roomMatch.map((r) => [r.meetingRoom.meetingRecordId, r.role]));

  return records.map((r) => {
    const role = r.calendarEvent?.participants[0]?.role ?? roleByMeeting.get(r.id) ?? null;
    return {
      meetingRecordId: r.id,
      title: r.title,
      whenUtc: r.scheduledStartUtc?.toISOString() ?? null,
      status: r.status,
      meetingKind: r.meetingKind,
      seriesTitle: r.series?.title ?? null,
      purpose: r.purpose,
      decisionCount: r._count.decisions,
      actionCount: r._count.actions,
      hasOutcome: r.outcome != null,
      role,
    };
  });
}

/* ─── Conversations section (Part 8) ─────────────────────────────────────── */

export interface ContactConversationEntry {
  id: string;
  subject: string;
  senderName: string;
  senderEmail: string;
  snippet: string;
  messageCount: number;
  lastMessageAt: string;
  isRead: boolean;
  isStarred: boolean;
  provider: string;
  folder: string;
}

export async function getContactConversations(
  userId: string,
  contactId: string,
): Promise<ContactConversationEntry[]> {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId },
    include: { identities: { where: { kind: "email" } } },
  });
  if (!contact) return [];
  const emails = [normalizeEmail(contact.emailAddress), ...contact.identities.map((i) => i.value)];

  const conversations = await prisma.conversation.findMany({
    where: { userId, messages: { some: { participants: { some: { emailAddress: { in: emails } } } } } },
    include: { inboxStates: { where: { userId } } },
    orderBy: { lastMessageAt: "desc" },
    take: 30,
  });

  return conversations.map((c) => {
    const state = c.inboxStates[0];
    return {
      id: c.id,
      subject: c.subject,
      senderName: c.senderName,
      senderEmail: c.senderEmail,
      snippet: c.snippet,
      messageCount: c.messageCount,
      lastMessageAt: c.lastMessageAt.toISOString(),
      isRead: state?.isRead ?? false,
      isStarred: state?.isStarred ?? false,
      provider: c.provider,
      folder: c.folder,
    };
  });
}

/* ─── Shared context section (Part 4.6) ──────────────────────────────────── */

export interface ContactContextEntry {
  kind: "decision" | "document" | "note";
  title: string;
  detail: string;
  at: string;
  meetingRecordId: string | null;
  meetingTitle: string | null;
  status?: string;
}

export async function getContactSharedContext(
  user: { id: string; email: string },
  contactId: string,
): Promise<ContactContextEntry[]> {
  const meetings = await getContactMeetings(user, contactId);
  const meetingIds = meetings.map((m) => m.meetingRecordId).filter((v): v is string => !!v);
  if (!meetingIds.length) return [];
  const meetingTitleById = new Map(meetings.map((m) => [m.meetingRecordId!, m.title]));

  const [decisions, documents, sharedNotes] = await Promise.all([
    prisma.meetingDecision.findMany({
      where: { meetingRecordId: { in: meetingIds }, status: "approved" },
      orderBy: { decidedAt: "desc" },
      take: 12,
    }),
    prisma.meetingDocument.findMany({
      where: { meetingRecordId: { in: meetingIds } },
      orderBy: { createdAt: "desc" },
      take: 12,
    }),
    prisma.meetingNoteDoc.findMany({
      where: { meetingRecordId: { in: meetingIds }, visibility: "shared" },
      include: { blocks: { orderBy: { position: "asc" }, take: 6 } },
      orderBy: { updatedAt: "desc" },
      take: 4,
    }),
  ]);

  const entries: ContactContextEntry[] = [];
  for (const d of decisions) {
    entries.push({
      kind: "decision",
      title: d.title,
      detail: d.outcome || d.description,
      at: (d.decidedAt ?? d.createdAt).toISOString(),
      meetingRecordId: d.meetingRecordId,
      meetingTitle: meetingTitleById.get(d.meetingRecordId) ?? null,
      status: d.status,
    });
  }
  for (const doc of documents) {
    entries.push({
      kind: "document",
      title: doc.name,
      detail: doc.kind === "link" ? doc.url : `${doc.mimeType || "file"}${doc.fileSizeBytes ? ` · ${Math.round(Number(doc.fileSizeBytes) / 1024)} KB` : ""}`,
      at: doc.createdAt.toISOString(),
      meetingRecordId: doc.meetingRecordId,
      meetingTitle: meetingTitleById.get(doc.meetingRecordId) ?? null,
    });
  }
  for (const note of sharedNotes) {
    entries.push({
      kind: "note",
      title: "Shared meeting notes",
      detail: note.blocks
        .filter((b) => b.text.trim())
        .map((b) => b.text)
        .join(" · ")
        .slice(0, 220),
      at: note.updatedAt.toISOString(),
      meetingRecordId: note.meetingRecordId,
      meetingTitle: meetingTitleById.get(note.meetingRecordId) ?? null,
    });
  }
  return entries.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 18);
}
