import { prisma } from "@/lib/server/db";
import { organizedMeetingsWhere } from "@/lib/server/tenant";
import type { ContactSort } from "./model";
import { labelKey } from "./model";

/**
 * People directory + overview queries (Phase 8, Parts 2–3).
 *
 * Every query scopes by userId first. Directory search covers name, email,
 * organization, title and tag labels — all values the user already owns.
 * Card enrichment (next meeting, affiliation) is batched: one query per
 * facet, never per-contact.
 */

export interface DirectoryFilters {
  q?: string | null;
  organizationId?: string | null;
  tagId?: string | null;
  starred?: boolean;
  archived?: boolean;
  sort?: ContactSort;
  take?: number;
}

export interface DirectoryCard {
  id: string;
  name: string;
  emailAddress: string;
  title: string | null;
  organization: string | null;
  organizationId: string | null;
  phone: string | null;
  location: string | null;
  avatarToken: string;
  isStarred: boolean;
  archived: boolean;
  source: string;
  lastInteractionAt: string | null;
  createdAt: string;
  tags: { id: string; label: string; colorToken: string }[];
  nextMeetingAt: string | null;
  nextMeetingTitle: string | null;
}

export async function listDirectory(userId: string, filters: DirectoryFilters): Promise<DirectoryCard[]> {
  const take = Math.min(filters.take ?? 60, 200);
  const term = filters.q?.trim().toLowerCase() ?? "";

  const contacts = await prisma.contact.findMany({
    where: {
      userId,
      mergedIntoId: null,
      archivedAt: filters.archived ? { not: null } : null,
      ...(filters.starred ? { isStarred: true } : {}),
      ...(filters.organizationId
        ? { affiliations: { some: { organizationId: filters.organizationId } } }
        : {}),
      ...(filters.tagId ? { tagAssignments: { some: { tagId: filters.tagId } } } : {}),
      ...(term
        ? {
            OR: [
              { name: { contains: term, mode: "insensitive" } },
              { emailAddress: { contains: term, mode: "insensitive" } },
              { organization: { contains: term, mode: "insensitive" } },
              { title: { contains: term, mode: "insensitive" } },
              { identities: { some: { value: { contains: term, mode: "insensitive" } } } },
              { tagAssignments: { some: { tag: { labelKey: { contains: term, mode: "insensitive" } } } } },
            ],
          }
        : {}),
    },
    orderBy: [
      ...(filters.sort === "name" ? [{ name: "asc" as const }] : []),
      ...(filters.sort === "added" ? [{ createdAt: "desc" as const }] : []),
      ...(filters.sort !== "name" && filters.sort !== "added"
        ? [{ isStarred: "desc" as const }, { lastInteractionAt: { sort: "desc" as const, nulls: "last" as const } }]
        : []),
    ],
    include: {
      tagAssignments: { include: { tag: true } },
      affiliations: { where: { endDate: null }, orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }], take: 1, include: { organization: { select: { id: true, name: true } } } },
    },
    take,
  });

  // Batch next-meeting enrichment via the calendar contact link (own events).
  const now = new Date();
  const participations = await prisma.eventParticipant.findMany({
    where: {
      contactId: { in: contacts.map((c) => c.id) },
      event: { ownerUserId: userId, deletedAt: null, status: "confirmed", startUtc: { gte: now } },
    },
    select: { contactId: true, event: { select: { title: true, startUtc: true } } },
    orderBy: { event: { startUtc: "asc" } },
    take: 400,
  });
  const nextMeeting = new Map<string, { at: Date; title: string }>();
  for (const p of participations) {
    if (!p.contactId) continue;
    if (!nextMeeting.has(p.contactId)) nextMeeting.set(p.contactId, { at: p.event.startUtc, title: p.event.title });
  }

  return contacts.map((contact) => ({
    id: contact.id,
    name: contact.name,
    emailAddress: contact.emailAddress,
    title: contact.title || null,
    organization: contact.affiliations[0]?.organization.name ?? contact.organization ?? null,
    organizationId: contact.affiliations[0]?.organizationId ?? null,
    phone: contact.phone || null,
    location: contact.location || null,
    avatarToken: contact.avatarToken,
    isStarred: contact.isStarred,
    archived: contact.archivedAt != null,
    source: contact.source,
    lastInteractionAt: contact.lastInteractionAt?.toISOString() ?? null,
    createdAt: contact.createdAt.toISOString(),
    tags: contact.tagAssignments
      .map((a) => ({ id: a.tag.id, label: a.tag.label, colorToken: a.tag.colorToken }))
      .sort((a, b) => a.label.localeCompare(b.label)),
    nextMeetingAt: nextMeeting.get(contact.id)?.at.toISOString() ?? null,
    nextMeetingTitle: nextMeeting.get(contact.id)?.title ?? null,
  }));
}

/* ─── Overview (Part 2) ─────────────────────────────────────────────────── */

export interface PeopleOverview {
  totalPeople: number;
  organizations: number;
  openFollowUps: number;
  recentlyContacted: DirectoryCard[];
  recentlyAdded: DirectoryCard[];
  upcomingMeetings: {
    id: string;
    title: string;
    startUtc: string;
    contactId: string | null;
    contactName: string | null;
  }[];
  pendingFollowUps: {
    id: string;
    title: string;
    dueAt: string | null;
    status: string;
    contactId: string | null;
    contactName: string | null;
  }[];
  recentActivity: {
    kind: "meeting" | "decision" | "action";
    title: string;
    at: string;
    meetingId: string;
    meetingTitle: string;
    contactName: string | null;
  }[];
  frequentlyContacted: { contactId: string; name: string; count: number }[];
  duplicates: number;
}

export async function getPeopleOverview(userId: string): Promise<PeopleOverview> {
  const now = new Date();
  const since = new Date(now.getTime() - 90 * 24 * 3600 * 1000);

  const [
    totalPeople,
    organizations,
    openFollowUps,
    recentlyContactedRows,
    recentlyAddedRows,
    upcomingParticipations,
    followUpRows,
    recentMeetings,
    messageParticipants,
    duplicateCount,
  ] = await Promise.all([
    prisma.contact.count({ where: { userId, archivedAt: null, mergedIntoId: null } }),
    prisma.contactOrganization.count({ where: { userId } }),
    prisma.followUp.count({ where: { userId, contactId: { not: null }, status: "open" } }),
    prisma.contact.findMany({
      where: { userId, archivedAt: null, mergedIntoId: null, lastInteractionAt: { not: null } },
      orderBy: { lastInteractionAt: "desc" },
      take: 6,
    }),
    prisma.contact.findMany({
      where: { userId, archivedAt: null, mergedIntoId: null },
      orderBy: { createdAt: "desc" },
      take: 6,
    }),
    prisma.eventParticipant.findMany({
      where: {
        event: { ownerUserId: userId, deletedAt: null, status: "confirmed", startUtc: { gte: now } },
        contactId: { not: null },
      },
      select: { contactId: true, event: { select: { id: true, title: true, startUtc: true } } },
      orderBy: { event: { startUtc: "asc" } },
      take: 60,
    }),
    prisma.followUp.findMany({
      where: { userId, contactId: { not: null }, status: { in: ["open", "snoozed"] } },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: 6,
      include: { contact: { select: { id: true, name: true } } },
    }),
    prisma.meetingRecord.findMany({
      where: { ...organizedMeetingsWhere(userId), status: "completed", updatedAt: { gte: since } },
      orderBy: { updatedAt: "desc" },
      take: 12,
      include: {
        decisions: { where: { status: "approved" }, orderBy: { decidedAt: "desc" }, take: 2 },
        actions: { where: { status: { in: ["accepted", "assigned", "completed"] } }, orderBy: { updatedAt: "desc" }, take: 3 },
        calendarEvent: { select: { participants: { select: { contactId: true, name: true } } } },
      },
    }),
    prisma.messageParticipant.findMany({
      where: {
        role: "from",
        message: { conversation: { userId }, sentAt: { gte: since } },
      },
      select: { emailAddress: true },
      take: 3000,
    }),
    countDuplicateSuggestions(userId),
  ]);

  // Upcoming meetings with contacts (deduped per event, first contact wins).
  const seenEvents = new Set<string>();
  const upcomingMeetings: PeopleOverview["upcomingMeetings"] = [];
  for (const p of upcomingParticipations) {
    if (seenEvents.has(p.event.id)) continue;
    seenEvents.add(p.event.id);
    upcomingMeetings.push({
      id: p.event.id,
      title: p.event.title,
      startUtc: p.event.startUtc.toISOString(),
      contactId: p.contactId,
      contactName: null,
    });
    if (upcomingMeetings.length >= 5) break;
  }
  // Resolve participant contact names once.
  const contactIdsForNames = upcomingMeetings.map((m) => m.contactId).filter((v): v is string => !!v);
  const nameRows = contactIdsForNames.length
    ? await prisma.contact.findMany({ where: { id: { in: contactIdsForNames } }, select: { id: true, name: true } })
    : [];
  const nameById = new Map(nameRows.map((r) => [r.id, r.name]));
  for (const m of upcomingMeetings) m.contactName = m.contactId ? (nameById.get(m.contactId) ?? null) : null;

  // Recent relationship activity: approved decisions + active actions from
  // recent completed meetings, attributed to a participating contact.
  const recentActivity: PeopleOverview["recentActivity"] = [];
  for (const meeting of recentMeetings) {
    const participants = meeting.calendarEvent?.participants ?? [];
    const contactNames = participants.filter((p) => p.contactId).map((p) => p.name);
    for (const decision of meeting.decisions) {
      recentActivity.push({
        kind: "decision",
        title: decision.title,
        at: (decision.decidedAt ?? decision.updatedAt).toISOString(),
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        contactName: contactNames[0] ?? null,
      });
    }
    for (const action of meeting.actions) {
      recentActivity.push({
        kind: "action",
        title: action.title,
        at: action.updatedAt.toISOString(),
        meetingId: meeting.id,
        meetingTitle: meeting.title,
        contactName: contactNames[0] ?? null,
      });
    }
    if (recentActivity.length >= 24) break;
  }
  recentActivity.sort((a, b) => b.at.localeCompare(a.at));

  // Frequently contacted: inbound message count per sender email in 90 days,
  // mapped to contacts — only shown where the count is real.
  const countsByEmail = new Map<string, number>();
  for (const p of messageParticipants) {
    const email = p.emailAddress.toLowerCase();
    countsByEmail.set(email, (countsByEmail.get(email) ?? 0) + 1);
  }
  const topEmails = [...countsByEmail.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const frequentRows = topEmails.length
    ? await prisma.contact.findMany({
        where: { userId, emailAddress: { in: topEmails.map(([e]) => e) }, archivedAt: null, mergedIntoId: null },
        select: { id: true, name: true, emailAddress: true },
      })
    : [];
  const frequentlyContacted = frequentRows
    .map((c) => ({ contactId: c.id, name: c.name, count: countsByEmail.get(c.emailAddress.toLowerCase()) ?? 0 }))
    .filter((c) => c.count >= 2)
    .sort((a, b) => b.count - a.count)
    .slice(0, 5);

  const toCard = async (rows: typeof recentlyContactedRows): Promise<DirectoryCard[]> => {
    const ids = rows.map((r) => r.id);
    const [tagRows, affRows, nextRows] = await Promise.all([
      prisma.contactTagAssignment.findMany({
        where: { contactId: { in: ids } },
        include: { tag: true },
      }),
      prisma.contactAffiliation.findMany({
        where: { contactId: { in: ids }, endDate: null },
        include: { organization: { select: { id: true, name: true } } },
      }),
      prisma.eventParticipant.findMany({
        where: {
          contactId: { in: ids },
          event: { ownerUserId: userId, deletedAt: null, status: "confirmed", startUtc: { gte: now } },
        },
        select: { contactId: true, event: { select: { title: true, startUtc: true } } },
        orderBy: { event: { startUtc: "asc" } },
        take: 200,
      }),
    ]);
    const tagsBy = new Map<string, { id: string; label: string; colorToken: string }[]>();
    for (const a of tagRows) {
      const list = tagsBy.get(a.contactId) ?? [];
      list.push({ id: a.tag.id, label: a.tag.label, colorToken: a.tag.colorToken });
      tagsBy.set(a.contactId, list);
    }
    const orgBy = new Map<string, { id: string; name: string }>();
    for (const a of affRows) if (!orgBy.has(a.contactId)) orgBy.set(a.contactId, a.organization);
    const nextBy = new Map<string, { at: Date; title: string }>();
    for (const p of nextRows) if (p.contactId && !nextBy.has(p.contactId)) nextBy.set(p.contactId, { at: p.event.startUtc, title: p.event.title });
    return rows.map((contact) => ({
      id: contact.id,
      name: contact.name,
      emailAddress: contact.emailAddress,
      title: contact.title || null,
      organization: orgBy.get(contact.id)?.name ?? contact.organization ?? null,
      organizationId: orgBy.get(contact.id)?.id ?? null,
      phone: contact.phone || null,
      location: contact.location || null,
      avatarToken: contact.avatarToken,
      isStarred: contact.isStarred,
      archived: false,
      source: contact.source,
      lastInteractionAt: contact.lastInteractionAt?.toISOString() ?? null,
      createdAt: contact.createdAt.toISOString(),
      tags: (tagsBy.get(contact.id) ?? []).sort((a, b) => a.label.localeCompare(b.label)),
      nextMeetingAt: nextBy.get(contact.id)?.at.toISOString() ?? null,
      nextMeetingTitle: nextBy.get(contact.id)?.title ?? null,
    }));
  };

  return {
    totalPeople,
    organizations,
    openFollowUps,
    recentlyContacted: await toCard(recentlyContactedRows),
    recentlyAdded: await toCard(recentlyAddedRows),
    upcomingMeetings: upcomingMeetings.slice(0, 5),
    pendingFollowUps: followUpRows.map((f) => ({
      id: f.id,
      title: f.title,
      dueAt: f.dueAt?.toISOString() ?? null,
      status: f.status,
      contactId: f.contactId,
      contactName: f.contact?.name ?? null,
    })),
    recentActivity: recentActivity.slice(0, 6),
    frequentlyContacted,
    duplicates: duplicateCount,
  };
}

/**
 * Duplicate suggestion count (Part 7): pairs of live contacts sharing a
 * normalized name (trailing parenthetical display suffixes like "(Northwind)"
 * are stripped — the same person is often listed with the company appended).
 * Suggestions only — merging is always a manual decision.
 */
export async function countDuplicateSuggestions(userId: string): Promise<number> {
  const contacts = await prisma.contact.findMany({
    where: { userId, archivedAt: null, mergedIntoId: null },
    select: { id: true, name: true },
    take: 1000,
  });
  const byName = new Map<string, number>();
  for (const c of contacts) {
    const key = labelKey(c.name).replace(/\s*\([^)]*\)\s*$/, "").replace(/[^\p{L}\p{N} ]/gu, "").trim();
    byName.set(key, (byName.get(key) ?? 0) + 1);
  }
  let pairs = 0;
  for (const count of byName.values()) pairs += Math.floor(count / 2);
  return pairs;
}
