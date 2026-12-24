import type { Commitment, CommitmentGroup, FocusItem, FocusPart } from "@/lib/home/model";
import { ASKS, chatsThatAsk, mailThatAsks, pressing, rankFocus } from "@/lib/home/model";
import { eventHref } from "@/lib/calendar/model";
import { prisma } from "@/lib/server/db";
import { organizedMeetingsWhere } from "@/lib/server/tenant";
import { DAY, type HomeContext } from "./context";

/** What waits for the user, from every module, in one ranked list. */
export async function loadFocus(context: HomeContext): Promise<FocusPart> {
  const { now } = context;
  const [day, commitments, approvals, bookings, invitations, calls, chats, mail] = await Promise.all([
    context.day(),
    context.commitments(),
    approvalsOf(context),
    bookingsOf(context),
    invitationsOf(context),
    callsAndThreads(context),
    context.chats(),
    context.mail(),
  ]);

  const items: FocusItem[] = [
    ...approvals,
    ...bookings,
    ...invitations,
    ...calls,
    ...chatsThatAsk(chats).map((chat): FocusItem => ({
      ...EMPTY,
      key: `mention:${chat.id}`,
      kind: "mention",
      title: chat.preview || "A new message",
      from: chat.kind === "direct" ? chat.sender : `${chat.sender} in ${chat.kind === "channel" ? `#${chat.title}` : chat.title}`,
      href: `/communicate/${chat.id}`,
      at: chat.at,
    })),
    ...mailThatAsks(mail.rows).map((row): FocusItem => ({
      ...EMPTY,
      key: `mail:${row.id}`,
      kind: "mail",
      title: row.subject,
      from: row.sender,
      href: `/inbox?conversation=${row.id}`,
      at: row.at,
      because: row.because,
    })),
    ...commitments
      .filter((item) => pressing(item, day.end.getTime()))
      .map((item): FocusItem => ({
        ...EMPTY,
        key: item.key,
        kind: item.needsAccept ? "assignment" : "commitment",
        title: item.title,
        from: item.from,
        href: item.href,
        dueAt: item.dueAt,
        level: item.level,
        commitment: item,
      })),
  ];

  const counts: Record<CommitmentGroup, number> = { overdue: 0, today: 0, upcoming: 0, waiting: 0, others: 0, completed: 0 };
  for (const item of commitments) counts[item.group] += 1;
  return { items: rankFocus(items, now.getTime(), day.start.getTime(), day.end.getTime()), commitments: inOrder(commitments), counts };
}

const EMPTY = { dueAt: null, at: null, level: "normal", because: null, eventId: null, commitment: null } as const;

const inOrder = (items: Commitment[]) =>
  [...items].sort((a, b) =>
    a.group === "completed" && b.group === "completed"
      ? (b.completedAt ?? "").localeCompare(a.completedAt ?? "")
      : (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9") || a.title.localeCompare(b.title),
  );

/** Decisions the user can settle: they organize the meeting or facilitate it. */
async function approvalsOf({ viewer, meetingsWhere }: HomeContext): Promise<FocusItem[]> {
  const rows = await prisma.meetingDecision.findMany({
    where: {
      status: "pending-approval",
      approvals: { none: { approverId: viewer.id } },
      meetingRecord: { OR: [organizedMeetingsWhere(viewer.id), { AND: [await meetingsWhere(), { workspace: { facilitatorUserId: viewer.id } }] }] },
    },
    select: { id: true, title: true, proposedById: true, proposedByName: true, meetingRecordId: true, createdAt: true, meetingRecord: { select: { title: true } } },
    orderBy: { createdAt: "asc" },
    take: 10,
  });
  return rows.map((row) => ({
    ...EMPTY,
    key: `approval:${row.id}`,
    kind: "approval",
    title: row.title,
    from: row.proposedByName && row.proposedById !== viewer.id ? `${row.proposedByName}, ${row.meetingRecord.title}` : row.meetingRecord.title,
    href: `/meetings/${row.meetingRecordId}?tab=decisions`,
    at: row.createdAt.toISOString(),
  }));
}

/** Booking requests that hold a slot until the host answers. */
async function bookingsOf({ viewer, now }: HomeContext): Promise<FocusItem[]> {
  const rows = await prisma.booking.findMany({
    where: { organizerUserId: viewer.id, status: "pending", eventStartUtc: { gte: now } },
    select: { id: true, guestName: true, eventStartUtc: true, createdAt: true, meetingType: { select: { name: true } } },
    orderBy: { eventStartUtc: "asc" },
    take: 10,
  });
  return rows.map((row) => ({
    ...EMPTY,
    key: `booking:${row.id}`,
    kind: "booking",
    title: row.meetingType.name,
    from: row.guestName,
    href: "/calendar/scheduling",
    dueAt: row.eventStartUtc.toISOString(),
    at: row.createdAt.toISOString(),
  }));
}

/** Unanswered invitations, also those too far ahead for the rest of Home. */
async function invitationsOf(context: HomeContext): Promise<FocusItem[]> {
  const { viewer, now } = context;
  const [{ horizon }, visible] = await Promise.all([context.day(), context.eventsWhere()]);
  const [near, far] = await Promise.all([
    context.events(),
    prisma.calendarEvent.findMany({
      where: {
        AND: [visible],
        ownerUserId: { not: viewer.id },
        status: "confirmed",
        startUtc: { gte: horizon },
        participants: { some: { emailAddress: viewer.email, rsvp: "pending" } },
      },
      select: { id: true, title: true, startUtc: true, owner: { select: { name: true } } },
      orderBy: { startUtc: "asc" },
      take: 5,
    }),
  ]);
  const item = (event: { id: string; title: string; from: string; startUtc: string; href: string }): FocusItem => ({
    ...EMPTY,
    key: `invitation:${event.id}`,
    kind: "invitation",
    title: event.title,
    from: event.from,
    href: event.href,
    dueAt: event.startUtc,
    eventId: event.id,
  });
  // One answer covers every date of a repeating event, so only its first counts.
  const seen = new Set<string>();
  const soon = near.filter((event) => {
    if (event.isOwner || event.myRsvp !== "pending" || event.over || Date.parse(event.endUtc) <= now.getTime() || seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  });
  return [
    ...soon.map((event) => item({ id: event.id, title: event.title, from: event.organizerName ?? "", startUtc: event.startUtc, href: event.href })),
    ...far.filter((event) => !seen.has(event.id)).map((event) => item({ id: event.id, title: event.title, from: event.owner.name, startUtc: event.startUtc.toISOString(), href: eventHref(event.id, event.startUtc) })),
  ].slice(0, 10);
}

/**
 * Missed calls, and answers in threads. Neither shows in the unread count of a
 * conversation, so the unread notification is their record.
 */
async function callsAndThreads({ viewer, now }: HomeContext): Promise<FocusItem[]> {
  const rows = await prisma.notification.findMany({
    where: { userId: viewer.id, readAt: null, createdAt: { gte: new Date(now.getTime() - 7 * DAY) }, OR: [{ kind: "call", title: { startsWith: "Missed call" } }, { kind: { in: ["thread", "mention"] }, href: { contains: "thread=" } }] },
    select: { id: true, kind: true, title: true, body: true, href: true, createdAt: true },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
  const item = (row: (typeof rows)[number]): FocusItem => ({
    ...EMPTY,
    key: `notification:${row.id}`,
    kind: row.kind === "call" ? "call" : "mention",
    title: row.kind === "call" ? row.title : row.body || row.title,
    from: row.kind === "call" ? (row.body ?? "") : row.title,
    href: row.href ?? "/communicate",
    at: row.createdAt.toISOString(),
    because: row.kind === "thread" ? "New reply in a thread" : null,
  });
  return [...rows.filter((row) => row.kind === "call").slice(0, ASKS), ...rows.filter((row) => row.kind !== "call").slice(0, ASKS)].map(item);
}
