import { prisma } from "@/lib/server/db";
import { conversationsWhere, sharedMeetings, visibleDocumentsWhere, type SharedMeeting, type Subject, type Viewer } from "./access";
import { getContactCommitments, type CommitmentView, type ContactCommitments } from "./commitments";
import type { TagView } from "./directory";
import { listContactNotes, type ContactNoteView } from "./notes";
import { literal, readFieldSources, type FieldSources, type IdentityLabel } from "./model";
import { directChats, pastMeetings } from "./timeline";
import { upcomingMeetings, type UpcomingMeeting } from "./upcoming";

/**
 * One person. The profile holds what belongs to the contact plus a few
 * dates; meetings, conversations and the rest are read when their section is
 * opened, each under its own rules.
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
    website: string | null;
    avatarToken: string;
    isStarred: boolean;
    archived: boolean;
    source: string;
    createdAt: string;
    fieldSources: FieldSources;
  };
  identities: { id: string; kind: string; value: string; label: IdentityLabel; source: string; isMain: boolean; lastSeenAt: string | null }[];
  affiliations: { id: string; organizationId: string; organizationName: string; title: string; startDate: string | null; endDate: string | null; isPrimary: boolean }[];
  tags: TagView[];
  notes: ContactNoteView[];
  workspaces: { id: string; name: string }[];
  /** Set when this record was merged into another. */
  mergedIntoId: string | null;
}

export async function getContactProfile(viewer: Viewer, subject: Subject): Promise<ContactProfile> {
  const { contact, emails } = subject;
  const [tags, { notes, workspaces }] = await Promise.all([
    prisma.contactTagAssignment.findMany({ where: { contactId: contact.id }, select: { tag: { select: { id: true, label: true, colorToken: true } } } }),
    listContactNotes(viewer, contact.id, emails),
  ]);
  const main = emails[0]!;
  const listed = contact.identities.some((item) => item.kind === "email" && item.value === main);
  return {
    contact: {
      id: contact.id,
      name: contact.name,
      emailAddress: contact.emailAddress,
      title: contact.title || null,
      organization: contact.organization || null,
      phone: contact.phone || null,
      location: contact.location || null,
      website: contact.website || null,
      avatarToken: contact.avatarToken,
      isStarred: contact.isStarred,
      archived: contact.archivedAt !== null,
      source: contact.source,
      createdAt: contact.createdAt.toISOString(),
      fieldSources: readFieldSources(contact.fieldSourcesJson),
    },
    identities: [
      ...(listed ? [] : [{ id: "main", kind: "email", value: main, label: "work" as const, source: contact.source, isMain: true, lastSeenAt: null }]),
      ...contact.identities.map((item) => ({
        id: item.id,
        kind: item.kind,
        value: item.value,
        label: item.label as IdentityLabel,
        source: item.source,
        isMain: item.kind === "email" && item.value === main,
        lastSeenAt: item.lastSeenAt?.toISOString() ?? null,
      })),
    ].sort((a, b) => Number(b.isMain) - Number(a.isMain)),
    affiliations: contact.affiliations.map((role) => ({
      id: role.id,
      organizationId: role.organizationId,
      organizationName: role.organization.name,
      title: role.title,
      startDate: role.startDate?.toISOString() ?? null,
      endDate: role.endDate?.toISOString() ?? null,
      isPrimary: role.isPrimary,
    })),
    tags: tags.map((item) => item.tag).sort((a, b) => a.label.localeCompare(b.label)),
    notes,
    workspaces,
    mergedIntoId: contact.mergedIntoId,
  };
}

/* ─── Continuity: dates and open ends, never a score ─────────────────────── */

export interface Suggestion {
  key: string;
  title: string;
  /** The fact it rests on. */
  reason: string;
  href: string;
  action: string;
}

export interface Continuity {
  lastInteraction: { kind: "email" | "meeting" | "chat"; title: string; at: string; href: string } | null;
  nextMeeting: UpcomingMeeting | null;
  openCommitments: number;
  overdueCommitments: number;
  suggestions: Suggestion[];
  /** What the records say, each with where it comes from. */
  insights: Insight[];
}

export interface Insight {
  key: string;
  text: string;
  source: string;
  href: string | null;
}

const DAY = 86_400_000;
const composeTo = (email: string) => `/inbox?compose=1&to=${encodeURIComponent(email)}`;

async function lastThread(userId: string, emails: string[]) {
  const thread = await prisma.conversation.findFirst({
    where: conversationsWhere(userId, emails),
    orderBy: { lastMessageAt: "desc" },
    select: {
      id: true,
      subject: true,
      lastMessageAt: true,
      inboxStates: { where: { userId }, select: { archivedAt: true } },
      messages: { orderBy: { sentAt: "desc" }, take: 1, select: { isFromOwner: true, participants: { where: { role: "from" }, select: { emailAddress: true } } } },
    },
  });
  if (!thread) return null;
  const last = thread.messages[0];
  return {
    id: thread.id,
    subject: thread.subject || "(no subject)",
    at: thread.lastMessageAt,
    // Their message is the newest one, and it was not filed away.
    theirTurn: Boolean(last && !last.isFromOwner && last.participants.some((person) => emails.includes(person.emailAddress.toLowerCase())) && !thread.inboxStates[0]?.archivedAt),
  };
}

export async function getContinuity(viewer: Viewer, subject: Subject): Promise<Continuity> {
  const { contact, emails } = subject;
  const now = new Date();
  const first = contact.name.split(" ")[0]!;
  const meetings = await sharedMeetings(viewer, emails);
  const recentIds = meetings.filter((item) => item.isHost && item.at <= now && now.getTime() - item.at.getTime() < 14 * DAY).map((item) => item.id);
  const [thread, past, upcoming, commitments, recaps, chats, shared] = await Promise.all([
    lastThread(viewer.id, emails),
    pastMeetings(viewer, emails, meetings, new Date(now.getTime() - 400 * DAY), now),
    upcomingMeetings(viewer, emails),
    getContactCommitments(viewer, subject, meetings),
    recentIds.length
      ? prisma.meetingOutcome.findMany({ where: { meetingRecordId: { in: recentIds }, reviewedAt: { not: null }, followUpStatus: { not: "sent" } }, select: { meetingRecordId: true, meetingRecord: { select: { title: true } } }, take: 1 })
      : [],
    directChats(viewer, emails, subject.accountId ?? null, new Date(now.getTime() - 400 * DAY), now, 1),
    subject.accountId
      ? prisma.organization.findMany({ where: { personal: false, AND: [viewer.id, subject.accountId].map((userId) => ({ memberships: { some: { userId } } })) }, select: { id: true, name: true, teams: { where: { AND: [viewer.id, subject.accountId].map((userId) => ({ members: { some: { userId } } })) }, select: { name: true } } } })
      : [],
  ]);

  const met = past[0];
  const chat = chats[0];
  const candidates = [
    ...(thread ? [{ kind: "email" as const, title: thread.subject, at: thread.at, href: `/inbox?c=${thread.id}` }] : []),
    ...(met ? [{ kind: "meeting" as const, title: met.title, at: met.at, href: met.href }] : []),
    ...(chat ? [{ kind: "chat" as const, title: chat.title, at: chat.at, href: chat.href! }] : []),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  const open = [...commitments.mine, ...commitments.theirs, ...commitments.waiting];
  const next = upcoming[0] ?? null;

  const suggestions: Suggestion[] = [];
  const waited = thread ? Math.floor((now.getTime() - thread.at.getTime()) / DAY) : 0;
  if (thread?.theirTurn && waited >= 1 && waited <= 30) {
    suggestions.push({ key: "reply", title: `Reply to “${thread.subject}”`, reason: `${first} wrote last, ${waited === 1 ? "yesterday" : `${waited} days ago`}.`, href: `/inbox?c=${thread.id}`, action: "Open" });
  }
  const lateMine = commitments.mine.find((item) => item.overdue);
  if (lateMine) suggestions.push({ key: "mine", title: `Finish “${lateMine.title}”`, reason: `You owe this and it is past its due date. From ${lateMine.source}.`, href: lateMine.href ?? `/people/${contact.id}?tab=commitments`, action: "Open" });
  const lateTheirs = [...commitments.theirs, ...commitments.waiting].find((item) => item.overdue);
  if (lateTheirs && contact.emailAddress) suggestions.push({ key: "theirs", title: `Ask about “${lateTheirs.title}”`, reason: `${first} owes this and it is past its due date. From ${lateTheirs.source}.`, href: composeTo(contact.emailAddress), action: "Write" });
  if (next && new Date(next.startUtc).getTime() - now.getTime() < 3 * DAY) {
    suggestions.push({ key: "prepare", title: `Prepare for “${next.title}”`, reason: "It is your next meeting together.", href: `/people/${contact.id}?tab=prepare`, action: "Prepare" });
  }
  const recap = recaps[0];
  if (recap) {
    suggestions.push({ key: "recap", title: `Share the recap of “${recap.meetingRecord.title}”`, reason: "You reviewed the outcome; the follow-up hasn't been sent.", href: `/meetings/${recap.meetingRecordId}?tab=outcomes`, action: "Open" });
  }
  return {
    lastInteraction: candidates[0] ? { ...candidates[0], at: candidates[0].at.toISOString() } : null,
    nextMeeting: next,
    openCommitments: open.length,
    overdueCommitments: open.filter((item) => item.overdue).length,
    suggestions: suggestions.slice(0, 4),
    insights: insightsOf(contact.name.split(" ")[0]!, past, open, shared),
  };
}

/** Counts and names from the records above. Nothing is guessed, and nothing is said when there is nothing. */
function insightsOf(first: string, past: Awaited<ReturnType<typeof pastMeetings>>, open: CommitmentView[], shared: { id: string; name: string; teams: { name: string }[] }[]): Insight[] {
  const insights: Insight[] = [];
  const topics = new Map<string, typeof past>();
  for (const item of past) topics.set(item.title.trim().toLowerCase(), [...(topics.get(item.title.trim().toLowerCase()) ?? []), item]);
  const again = [...topics.values()].sort((a, b) => b.length - a.length)[0];
  if (again && again.length >= 2) insights.push({ key: "topic", text: `You met ${again.length} times for “${again[0]!.title}”.`, source: again[0]!.source, href: again[0]!.href });
  const mine = open.filter((item) => item.ownerName === "You").length;
  if (open.length > 0) insights.push({ key: "open", text: [mine ? `You owe ${first} ${mine === 1 ? "one thing" : `${mine} things`}` : null, open.length - mine ? `${first} owes you ${open.length - mine === 1 ? "one thing" : `${open.length - mine} things`}` : null].filter(Boolean).join(", ") + ".", source: open[0]!.source, href: open[0]!.href });
  for (const item of shared.slice(0, 2)) insights.push({ key: `org:${item.id}`, text: item.teams.length ? `You both work at ${item.name}, in ${item.teams.map((team) => team.name).join(" and ")}.` : `You both work at ${item.name}.`, source: "Organization", href: `/people/workspace/${item.id}` });
  return insights;
}

/* ─── Meetings ──────────────────────────────────────────────────────────── */

export interface PastMeeting {
  key: string;
  title: string;
  purpose: string;
  startUtc: string;
  href: string;
  meetingId: string | null;
  recurring: boolean;
  decisions: number;
  openActions: number;
  reviewed: boolean;
}

export interface ContactMeetings {
  upcoming: UpcomingMeeting[];
  past: PastMeeting[];
  morePast: boolean;
}

export async function getContactMeetings(viewer: Viewer, emails: string[], limit = 30): Promise<ContactMeetings> {
  const now = new Date();
  const meetings = await sharedMeetings(viewer, emails);
  const [upcoming, past] = await Promise.all([
    upcomingMeetings(viewer, emails),
    pastMeetings(viewer, emails, meetings, new Date(now.getTime() - 5 * 365 * DAY), now),
  ]);
  const shown = past.slice(0, limit);
  const ids = [...new Set(shown.flatMap((item) => item.meetingId ?? []))];
  const [decisions, actions, outcomes] = ids.length
    ? await Promise.all([
        prisma.meetingDecision.groupBy({ by: ["meetingRecordId"], where: { meetingRecordId: { in: ids }, status: "approved" }, _count: true }),
        prisma.meetingAction.groupBy({ by: ["meetingRecordId"], where: { meetingRecordId: { in: ids }, status: { in: ["assigned", "accepted", "blocked"] } }, _count: true }),
        prisma.meetingOutcome.findMany({ where: { meetingRecordId: { in: ids }, reviewedAt: { not: null } }, select: { meetingRecordId: true } }),
      ])
    : [[], [], []];
  const count = (rows: { meetingRecordId: string; _count: number }[], id: string | null) => rows.find((row) => row.meetingRecordId === id)?._count ?? 0;
  return {
    upcoming: upcoming.slice(0, 20),
    past: shown.map((item) => ({
      key: item.key,
      title: item.title,
      purpose: item.purpose,
      startUtc: item.at.toISOString(),
      href: item.href,
      meetingId: item.meetingId,
      recurring: item.recurring,
      // One record serves every date of a repeating event, so its totals would mislead.
      decisions: item.recurring ? 0 : count(decisions, item.meetingId),
      openActions: item.recurring ? 0 : count(actions, item.meetingId),
      reviewed: !item.recurring && outcomes.some((row) => row.meetingRecordId === item.meetingId),
    })),
    morePast: past.length > limit,
  };
}

/* ─── Conversations ─────────────────────────────────────────────────────── */

export interface ContactThread {
  id: string;
  subject: string;
  senderName: string;
  snippet: string;
  messageCount: number;
  hasAttachments: boolean;
  lastMessageAt: string;
  isRead: boolean;
}

export async function getContactConversations(
  userId: string,
  emails: string[],
  query: { q?: string | null; page?: number } = {},
): Promise<{ threads: ContactThread[]; more: boolean }> {
  const size = 20;
  const page = Math.max(1, query.page ?? 1);
  const term = query.q?.trim().slice(0, 120);
  const match = term ? { contains: literal(term), mode: "insensitive" as const } : null;
  const rows = await prisma.conversation.findMany({
    where: { AND: [conversationsWhere(userId, emails), ...(match ? [{ OR: [{ subject: match }, { messages: { some: { bodyPlain: match } } }] }] : [])] },
    orderBy: [{ lastMessageAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * size,
    take: size + 1,
    select: { id: true, subject: true, senderName: true, snippet: true, messageCount: true, hasAttachments: true, lastMessageAt: true, inboxStates: { where: { userId }, select: { isRead: true } } },
  });
  return {
    threads: rows.slice(0, size).map((row) => ({
      id: row.id,
      subject: row.subject || "(no subject)",
      senderName: row.senderName,
      snippet: row.snippet,
      messageCount: row.messageCount,
      hasAttachments: row.hasAttachments,
      lastMessageAt: row.lastMessageAt.toISOString(),
      isRead: row.inboxStates[0]?.isRead ?? false,
    })),
    more: rows.length > size,
  };
}

/** The last messages of one thread, for a look without leaving the profile. */
export async function previewThread(userId: string, emails: string[], conversationId: string) {
  const thread = await prisma.conversation.findFirst({
    where: { AND: [{ id: conversationId }, conversationsWhere(userId, emails)] },
    select: {
      messages: {
        orderBy: { sentAt: "desc" },
        take: 3,
        select: { id: true, sentAt: true, bodyPlain: true, isFromOwner: true, participants: { where: { role: "from" }, select: { name: true, emailAddress: true } } },
      },
    },
  });
  return (
    thread?.messages.reverse().map((message) => ({
      id: message.id,
      from: message.isFromOwner ? "You" : (message.participants[0]?.name || message.participants[0]?.emailAddress || "Unknown sender"),
      sentAt: message.sentAt.toISOString(),
      text: message.bodyPlain.trim().slice(0, 1500),
    })) ?? null
  );
}

/* ─── Shared context ────────────────────────────────────────────────────── */

export interface SharedContext {
  decisions: { id: string; title: string; outcome: string; at: string; meetingId: string; meetingTitle: string }[];
  documents: { id: string; name: string; kind: string; at: string; uploaderName: string; meetingId: string; meetingTitle: string }[];
  notes: { meetingId: string; meetingTitle: string; excerpt: string; at: string }[];
}

export async function getSharedContext(viewer: Viewer, emails: string[], known?: SharedMeeting[]): Promise<SharedContext> {
  const meetings = known ?? (await sharedMeetings(viewer, emails));
  const titleOf = new Map(meetings.map((item) => [item.id, item.title]));
  const within = { meetingRecordId: { in: [...titleOf.keys()] } };
  if (meetings.length === 0) return { decisions: [], documents: [], notes: [] };
  const [decisions, documents, docs] = await Promise.all([
    prisma.meetingDecision.findMany({ where: { ...within, status: "approved" }, orderBy: { decidedAt: { sort: "desc", nulls: "last" } }, take: 20 }),
    prisma.meetingDocument.findMany({ where: visibleDocumentsWhere(meetings), orderBy: { createdAt: "desc" }, take: 20 }),
    prisma.meetingNoteDoc.findMany({
      where: { ...within, visibility: "shared", blocks: { some: { deletedAt: null, text: { not: "" } } } },
      include: { blocks: { where: { deletedAt: null, text: { not: "" } }, orderBy: { position: "asc" }, take: 5, select: { text: true } } },
      orderBy: { updatedAt: "desc" },
      take: 8,
    }),
  ]);
  const at = (id: string) => ({ meetingId: id, meetingTitle: titleOf.get(id) ?? "" });
  return {
    decisions: decisions.map((row) => ({ id: row.id, title: row.title, outcome: row.outcome || row.description, at: (row.decidedAt ?? row.createdAt).toISOString(), ...at(row.meetingRecordId) })),
    documents: documents.map((row) => ({ id: row.id, name: row.name, kind: row.kind, at: row.createdAt.toISOString(), uploaderName: row.uploaderName, ...at(row.meetingRecordId) })),
    notes: docs.map((row) => ({ ...at(row.meetingRecordId), excerpt: row.blocks.map((block) => block.text).join(" ").slice(0, 280), at: row.updatedAt.toISOString() })),
  };
}

/* ─── Preparation ───────────────────────────────────────────────────────── */

export interface Brief {
  roles: string[];
  lastInteraction: Continuity["lastInteraction"];
  nextMeeting: UpcomingMeeting | null;
  recentThreads: { id: string; subject: string; snippet: string; at: string }[];
  recentMeetings: { title: string; at: string; href: string }[];
  mine: CommitmentView[];
  theirs: CommitmentView[];
  confirmed: SharedContext["decisions"];
  /** Proposed or under discussion: nobody has confirmed these. */
  unconfirmed: { id: string; title: string; status: string; meetingId: string; meetingTitle: string }[];
  /** Open ends worth raising, each with where it comes from. */
  topics: { key: string; text: string; reason: string; href: string | null }[];
}

/** Everything to know before a meeting, from records only. Works without AI. */
export async function getBrief(viewer: Viewer, subject: Subject): Promise<Brief> {
  const { contact, emails } = subject;
  const now = new Date();
  const meetings = await sharedMeetings(viewer, emails);
  const ids = meetings.map((item) => item.id);
  const [commitments, context, thread, conversations, past, upcoming, proposed, parked]: [
    ContactCommitments, SharedContext, Awaited<ReturnType<typeof lastThread>>, Awaited<ReturnType<typeof getContactConversations>>,
    Awaited<ReturnType<typeof pastMeetings>>, UpcomingMeeting[], { id: string; title: string; status: string; meetingRecordId: string }[], { id: string; text: string; meetingRecordId: string }[],
  ] = await Promise.all([
    getContactCommitments(viewer, subject, meetings),
    getSharedContext(viewer, emails, meetings),
    lastThread(viewer.id, emails),
    getContactConversations(viewer.id, emails),
    pastMeetings(viewer, emails, meetings, new Date(now.getTime() - 400 * DAY), now),
    upcomingMeetings(viewer, emails),
    ids.length
      ? prisma.meetingDecision.findMany({ where: { meetingRecordId: { in: ids }, status: { in: ["proposed", "under-discussion", "pending-approval", "deferred"] } }, orderBy: { createdAt: "desc" }, take: 8, select: { id: true, title: true, status: true, meetingRecordId: true } })
      : [],
    ids.length ? openParking(ids) : [],
  ]);
  const titleOf = new Map(meetings.map((item) => [item.id, item.title]));
  const unconfirmed = proposed.map((row) => ({ id: row.id, title: row.title, status: row.status, meetingId: row.meetingRecordId, meetingTitle: titleOf.get(row.meetingRecordId) ?? "" }));
  const met = past[0];
  const last = [
    ...(thread ? [{ kind: "email" as const, title: thread.subject, at: thread.at.toISOString(), href: `/inbox?c=${thread.id}` }] : []),
    ...(met ? [{ kind: "meeting" as const, title: met.title, at: met.at.toISOString(), href: met.href }] : []),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return {
    roles: contact.affiliations
      .filter((role) => !role.endDate || role.endDate > now)
      .map((role) => (role.title ? `${role.title}, ${role.organization.name}` : role.organization.name)),
    lastInteraction: last[0] ?? null,
    nextMeeting: upcoming[0] ?? null,
    recentThreads: conversations.threads.slice(0, 3).map((row) => ({ id: row.id, subject: row.subject, snippet: row.snippet, at: row.lastMessageAt })),
    recentMeetings: past.slice(0, 3).map((row) => ({ title: row.title, at: row.at.toISOString(), href: row.href })),
    mine: commitments.mine.slice(0, 6),
    theirs: [...commitments.theirs, ...commitments.waiting].slice(0, 6),
    confirmed: context.decisions.slice(0, 5),
    unconfirmed: unconfirmed.slice(0, 5),
    topics: [
      ...[...commitments.mine, ...commitments.theirs, ...commitments.waiting]
        .filter((item) => item.overdue)
        .slice(0, 3)
        .map((item) => ({ key: item.key, text: item.title, reason: `Past its due date (${item.ownerName === "You" ? "yours" : "theirs"})`, href: item.href })),
      ...unconfirmed.slice(0, 3).map((item) => ({ key: `decision:${item.id}`, text: item.title, reason: `Not decided yet in ${item.meetingTitle}`, href: `/meetings/${item.meetingId}?tab=decisions` })),
      ...parked.slice(0, 3).map((item) => ({ key: `parked:${item.id}`, text: item.text, reason: `Set aside in ${titleOf.get(item.meetingRecordId) ?? "a meeting"}`, href: `/meetings/${item.meetingRecordId}?tab=parking` })),
      ...(thread?.theirTurn ? [{ key: "thread", text: thread.subject, reason: "Their last message has no reply", href: `/inbox?c=${thread.id}` }] : []),
    ],
  };
}

async function openParking(ids: string[]) {
  return prisma.meetingParkingItem.findMany({ where: { meetingRecordId: { in: ids }, status: "parked" }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, text: true, meetingRecordId: true } });
}

/** The brief as text for the assistant. Notes are not part of it. */
export function briefText(name: string, brief: Brief): { label: string; title: string; excerpt: string; url: string | null }[] {
  const day = (iso: string) => iso.slice(0, 10);
  const due = (item: CommitmentView) => `${item.title}${item.dueAt ? ` (due ${day(item.dueAt)}${item.overdue ? ", overdue" : ""})` : ""}, from ${item.source}`;
  const list = (label: string, title: string, lines: string[], url: string | null = null) => (lines.length ? [{ label, title, excerpt: lines.join("\n"), url }] : []);
  return [
    ...list("Contact", `Roles of ${name}`, brief.roles),
    ...list("Calendar", "Next meeting together", brief.nextMeeting ? [`${brief.nextMeeting.title}, ${brief.nextMeeting.startUtc}`] : [], brief.nextMeeting?.href),
    ...list("Meeting", "Recent meetings together", brief.recentMeetings.map((item) => `${day(item.at)}: ${item.title}`), brief.recentMeetings[0]?.href),
    ...list("Email", "Recent conversations", brief.recentThreads.map((item) => `${day(item.at)}: ${item.subject}. ${item.snippet}`), brief.recentThreads[0] ? `/inbox?c=${brief.recentThreads[0].id}` : null),
    ...list("Action", "CONFIRMED: what the user owes", brief.mine.map(due), brief.mine[0]?.href),
    ...list("Action", `CONFIRMED: what ${name} owes`, brief.theirs.map(due), brief.theirs[0]?.href),
    ...list("Decision", "CONFIRMED decisions", brief.confirmed.map((item) => `${day(item.at)}: ${item.title}${item.outcome ? `. ${item.outcome}` : ""} (${item.meetingTitle})`), brief.confirmed[0] ? `/meetings/${brief.confirmed[0].meetingId}?tab=decisions` : null),
    ...list("Decision", "NOT CONFIRMED: proposed or open decisions", brief.unconfirmed.map((item) => `[${item.status}] ${item.title} (${item.meetingTitle})`), brief.unconfirmed[0] ? `/meetings/${brief.unconfirmed[0].meetingId}?tab=decisions` : null),
  ];
}
