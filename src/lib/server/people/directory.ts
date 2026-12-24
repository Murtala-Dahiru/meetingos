import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { emailsOf, visibleMeetingsWhere, type Viewer } from "./access";
import { countDuplicateSuggestions } from "./duplicates";
import { followUpInclude, followUpView, type FollowUpView } from "./followups";
import { labelKey, literal, type ContactSort } from "./model";
import { contactsByEmail, upcomingMeetings, type UpcomingMeeting } from "./upcoming";

/**
 * The directory and the overview. Always one user's own contacts. What cards
 * show beyond the contact itself is fetched once per page, not per card.
 */

export interface DirectoryFilters {
  q?: string | null;
  organizationId?: string | null;
  tagId?: string | null;
  starred?: boolean;
  archived?: boolean;
  sort?: ContactSort;
  page?: number;
  take?: number;
}

export interface TagView {
  id: string;
  label: string;
  colorToken: string;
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
  tags: TagView[];
  nextMeeting: { title: string; startUtc: string; href: string } | null;
}

export interface DirectoryPage {
  contacts: DirectoryCard[];
  total: number;
  page: number;
  pageSize: number;
}

export const PAGE_SIZE = 50;

const cardInclude = {
  identities: { where: { kind: "email" }, select: { kind: true, value: true } },
  tagAssignments: { select: { tag: { select: { id: true, label: true, colorToken: true } } } },
  affiliations: { where: { isPrimary: true, endDate: null }, take: 1, select: { organizationId: true } },
} satisfies Prisma.ContactInclude;
type CardRow = Prisma.ContactGetPayload<{ include: typeof cardInclude }>;

function toCard(row: CardRow, meetings: UpcomingMeeting[]): DirectoryCard {
  const emails = new Set(emailsOf(row));
  const next = meetings.find((meeting) => meeting.emails.some((email) => emails.has(email)));
  return {
    id: row.id,
    name: row.name,
    emailAddress: row.emailAddress,
    title: row.title || null,
    organization: row.organization || null,
    organizationId: row.affiliations[0]?.organizationId ?? null,
    phone: row.phone || null,
    location: row.location || null,
    avatarToken: row.avatarToken,
    isStarred: row.isStarred,
    archived: row.archivedAt !== null,
    source: row.source,
    lastInteractionAt: row.lastInteractionAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    tags: row.tagAssignments.map((item) => item.tag).sort((a, b) => a.label.localeCompare(b.label)),
    nextMeeting: next ? { title: next.title, startUtc: next.startUtc, href: next.href } : null,
  };
}

/** Every word must match somewhere: "maya north" finds Maya at Northwind. */
export function searchWhere(q: string): Prisma.ContactWhereInput[] {
  return q
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .map((word) => {
      const match = { contains: literal(word), mode: "insensitive" as const };
      const digits = word.replace(/\D/g, "");
      return {
        OR: [
          { name: match },
          { emailAddress: match },
          { organization: match },
          { title: match },
          { location: match },
          { identities: { some: { value: match } } },
          ...(digits.length >= 4 ? [{ identities: { some: { kind: "phone", value: { contains: digits } } } }] : []),
          { affiliations: { some: { organization: { nameKey: { contains: literal(labelKey(word)) } } } } },
          { tagAssignments: { some: { tag: { labelKey: { contains: literal(labelKey(word)) } } } } },
        ],
      };
    });
}

export async function listDirectory(viewer: { id: string; email: string }, filters: DirectoryFilters): Promise<DirectoryPage> {
  const userId = viewer.id;
  const pageSize = Math.min(Math.max(filters.take ?? PAGE_SIZE, 1), 100);
  const page = Math.max(1, Math.floor(filters.page ?? 1));
  const where: Prisma.ContactWhereInput = {
    userId,
    mergedIntoId: null,
    archivedAt: filters.archived ? { not: null } : null,
    ...(filters.starred ? { isStarred: true } : {}),
    ...(filters.organizationId ? { affiliations: { some: { organizationId: filters.organizationId } } } : {}),
    ...(filters.tagId ? { tagAssignments: { some: { tagId: filters.tagId } } } : {}),
    ...(filters.q ? { AND: searchWhere(filters.q) } : {}),
  };
  const orderBy: Prisma.ContactOrderByWithRelationInput[] =
    filters.sort === "name"
      ? [{ name: "asc" }, { id: "asc" }]
      : filters.sort === "added"
        ? [{ createdAt: "desc" }, { id: "asc" }]
        : [{ lastInteractionAt: { sort: "desc", nulls: "last" } }, { name: "asc" }, { id: "asc" }];
  const [rows, total, meetings] = await Promise.all([
    prisma.contact.findMany({ where, orderBy, include: cardInclude, skip: (page - 1) * pageSize, take: pageSize }),
    prisma.contact.count({ where }),
    upcomingMeetings(viewer),
  ]);
  return { contacts: rows.map((row) => toCard(row, meetings)), total, page, pageSize };
}

/** Name and address only, for pickers. */
export async function suggestContacts(userId: string, q: string, take: number): Promise<{ id: string; name: string; emailAddress: string; organization: string | null; avatarToken: string }[]> {
  return prisma.contact.findMany({
    where: { userId, mergedIntoId: null, archivedAt: null, AND: searchWhere(q) },
    orderBy: [{ isStarred: "desc" }, { lastInteractionAt: { sort: "desc", nulls: "last" } }],
    select: { id: true, name: true, emailAddress: true, organization: true, avatarToken: true },
    take,
  });
}

/* ─── Filters ───────────────────────────────────────────────────────────── */

export interface DirectoryOptions {
  tags: (TagView & { people: number; organizations: number })[];
  organizations: { id: string; name: string }[];
}

export async function directoryOptions(userId: string): Promise<DirectoryOptions> {
  const [tags, organizations] = await Promise.all([
    prisma.contactTag.findMany({
      where: { userId },
      orderBy: { label: "asc" },
      include: { _count: { select: { assignments: { where: { contact: { mergedIntoId: null } } }, organizations: true } } },
    }),
    prisma.contactOrganization.findMany({ where: { userId, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true }, take: 1000 }),
  ]);
  return {
    tags: tags.map((tag) => ({ id: tag.id, label: tag.label, colorToken: tag.colorToken, people: tag._count.assignments, organizations: tag._count.organizations })),
    organizations,
  };
}

/* ─── Overview ──────────────────────────────────────────────────────────── */

export interface ActivityItem {
  key: string;
  kind: "decision" | "completed";
  title: string;
  at: string;
  meetingId: string;
  meetingTitle: string;
  people: { id: string; name: string }[];
}

export interface PeopleOverview {
  totalPeople: number;
  recentlyContacted: DirectoryCard[];
  recentlyAdded: DirectoryCard[];
  upcoming: { key: string; title: string; startUtc: string; href: string; people: { id: string; name: string; avatarToken: string }[] }[];
  followUps: FollowUpView[];
  openFollowUps: number;
  activity: ActivityItem[];
  /** Threads with each person in the last 90 days. */
  frequent: { id: string; name: string; avatarToken: string; conversations: number }[];
  duplicates: number;
}

export async function getPeopleOverview(viewer: Viewer): Promise<PeopleOverview> {
  const userId = viewer.id;
  const since = new Date(Date.now() - 90 * 86_400_000);
  const active = { userId, archivedAt: null, mergedIntoId: null };
  const openFollowUps = { userId, contactId: { not: null }, status: { in: ["open", "snoozed"] }, origin: { not: "ai-suggested" } };
  const visible = await visibleMeetingsWhere(viewer);
  const [totalPeople, recent, added, followUps, openCount, known, meetings, changes, senders, duplicates] = await Promise.all([
    prisma.contact.count({ where: active }),
    prisma.contact.findMany({ where: { ...active, lastInteractionAt: { not: null } }, orderBy: { lastInteractionAt: "desc" }, include: cardInclude, take: 6 }),
    prisma.contact.findMany({ where: active, orderBy: { createdAt: "desc" }, include: cardInclude, take: 5 }),
    prisma.followUp.findMany({ where: openFollowUps, include: followUpInclude, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], take: 6 }),
    prisma.followUp.count({ where: openFollowUps }),
    contactsByEmail(userId),
    upcomingMeetings(viewer),
    prisma.meetingRecord.findMany({
      where: {
        AND: [
          visible,
          { OR: [{ decisions: { some: { status: "approved", decidedAt: { gte: since } } } }, { actions: { some: { status: "completed", completedAt: { gte: since } } } }] },
        ],
      },
      orderBy: { updatedAt: "desc" },
      take: 20,
      select: {
        id: true,
        title: true,
        user: { select: { email: true } },
        decisions: { where: { status: "approved", decidedAt: { gte: since } }, orderBy: { decidedAt: "desc" }, take: 4, select: { id: true, title: true, decidedAt: true } },
        actions: { where: { status: "completed", completedAt: { gte: since } }, orderBy: { completedAt: "desc" }, take: 4, select: { id: true, title: true, completedAt: true } },
        calendarEvent: { select: { participants: { select: { emailAddress: true } } } },
        invitations: { where: { status: { not: "revoked" } }, select: { email: true } },
      },
    }),
    prisma.$queryRaw<{ email: string; threads: bigint }[]>`
      SELECT lower(p."emailAddress") AS email, count(DISTINCT m."conversationId") AS threads
      FROM "MessageParticipant" p JOIN "Message" m ON m."id" = p."messageId" JOIN "Conversation" c ON c."id" = m."conversationId"
      WHERE c."userId" = ${userId} AND m."sentAt" >= ${since} AND p."role" IN ('from', 'to')
      GROUP BY 1 ORDER BY 2 DESC LIMIT 40`,
    countDuplicateSuggestions(userId),
  ]);

  const peopleOf = (emails: string[]) => [...new Map(emails.flatMap((email) => known.get(email.toLowerCase()) ?? []).map((person) => [person.id, person])).values()];
  const activity = changes
    .flatMap((meeting): ActivityItem[] => {
      const people = peopleOf([meeting.user.email, ...(meeting.calendarEvent?.participants.map((item) => item.emailAddress) ?? []), ...meeting.invitations.map((item) => item.email)]);
      if (people.length === 0) return [];
      const base = { meetingId: meeting.id, meetingTitle: meeting.title, people: people.map(({ id, name }) => ({ id, name })) };
      return [
        ...meeting.decisions.map((item) => ({ ...base, key: `d:${item.id}`, kind: "decision" as const, title: item.title, at: item.decidedAt!.toISOString() })),
        ...meeting.actions.map((item) => ({ ...base, key: `a:${item.id}`, kind: "completed" as const, title: item.title, at: item.completedAt!.toISOString() })),
      ];
    })
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);

  const threads = new Map<string, { id: string; name: string; avatarToken: string; conversations: number }>();
  for (const row of senders) {
    const person = known.get(row.email);
    if (person) threads.set(person.id, { ...person, conversations: (threads.get(person.id)?.conversations ?? 0) + Number(row.threads) });
  }

  return {
    totalPeople,
    recentlyContacted: recent.map((row) => toCard(row, meetings)),
    recentlyAdded: added.map((row) => toCard(row, meetings)),
    upcoming: meetings
      .map(({ emails, ...meeting }) => ({ ...meeting, people: peopleOf(emails) }))
      .filter((meeting) => meeting.people.length > 0)
      .slice(0, 5)
      .map(({ key, title, startUtc, href, people }) => ({ key, title, startUtc, href, people })),
    followUps: followUps.map((row) => followUpView(row)),
    openFollowUps: openCount,
    activity,
    // Once is not "frequent".
    frequent: [...threads.values()].filter((item) => item.conversations >= 2).sort((a, b) => b.conversations - a.conversations).slice(0, 5),
    duplicates,
  };
}
