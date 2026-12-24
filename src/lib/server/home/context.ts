import { Prisma } from "@prisma/client";
import type { CalendarEventView } from "@/lib/calendar/model";
import { eventHref } from "@/lib/calendar/model";
import { addDaysInZone, allDayRange, dayKeyInZone, startOfDayInZone } from "@/lib/calendar/tz";
import type { ChatRow, Commitment, HomeEvent, Level } from "@/lib/home/model";
import { groupOf, pickNext } from "@/lib/home/model";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { getRangeOccurrences, visibleEventsWhere } from "@/lib/server/calendar/queries";
import { summaries } from "@/lib/server/communicate/conversations";
import { prisma } from "@/lib/server/db";
import { visibleMeetingsWhere } from "@/lib/server/people/access";
import { sameName } from "@/lib/server/same-name";
import type { OrgRole, TenantContext } from "@/lib/server/tenant";
import { homeMail } from "./mail";

/**
 * What several parts of Home need, asked for once per request and only by the
 * parts that were asked for. Each query is bound to the viewer; nothing here
 * takes an id from the browser.
 *
 * The calendar and commitments are the person's own and span their
 * organizations, as they do in Calendar and Inbox. Conversations, outcomes and
 * news follow the active organization, as in Communicate and Meetings.
 */

export interface HomeViewer {
  id: string;
  email: string;
  name: string;
  organization: { id: string; name: string; personal: boolean };
  role: OrgRole;
}

export const viewerOf = (tenant: TenantContext): HomeViewer => ({
  id: tenant.user.id,
  email: tenant.user.email.toLowerCase(),
  name: tenant.user.name,
  organization: tenant.organization,
  role: tenant.role,
});

export const DAY = 86_400_000;
/** How far ahead Home looks for what comes next. */
export const HORIZON_DAYS = 14;
const COMPLETED_DAYS = 7;

/** One promise per question, however many parts ask it. */
const once = <T>(load: () => Promise<T>) => {
  let result: Promise<T> | undefined;
  return () => (result ??= load());
};

export type HomeContext = ReturnType<typeof homeContext>;

export function homeContext(viewer: HomeViewer, now: Date) {
  const zone = once(async () => {
    const preference = await ensureSchedulingPreference(viewer.id);
    return { timeZone: preference.timeZone, timeZoneSet: preference.timeZoneSetAt !== null };
  });
  const day = once(async () => {
    const { timeZone } = await zone();
    const start = startOfDayInZone(now, timeZone);
    return { timeZone, key: dayKeyInZone(now, timeZone), start, end: addDaysInZone(start, 1, timeZone), after: addDaysInZone(start, 2, timeZone), horizon: addDaysInZone(start, HORIZON_DAYS, timeZone) };
  });
  // What the viewer may see, looked up once for all parts.
  const eventsWhere = once(() => visibleEventsWhere(viewer.id, viewer.email));
  const meetingsWhere = once(() => visibleMeetingsWhere(viewer));
  const views = once(async () => {
    const { start, horizon } = await day();
    return getRangeOccurrences(viewer.id, start, horizon, viewer.email);
  });
  /** Which meetings ended early: the calendar only knows the plan. */
  const records = once(async () =>
    prisma.meetingRecord.findMany({
      where: { calendarEvent: await eventsWhere(), OR: [{ status: "completed", scheduledStartUtc: { gte: new Date(now.getTime() - 2 * DAY) } }, { occurrenceIndex: { gt: 1 }, status: "scheduled" }] },
      select: { calendarEventId: true, status: true, occurrenceIndex: true, scheduledStartUtc: true },
    }),
  );
  const events = once(async () => {
    const [list, known] = await Promise.all([views(), records()]);
    const recordOf = new Map(known.map((record) => [record.calendarEventId, record]));
    return list
      .map((view) => {
        const record = recordOf.get(view.id);
        const over = Boolean(record && (record.status === "completed" || (record.scheduledStartUtc && view.occurrenceStartUtc < record.scheduledStartUtc.toISOString())));
        return toEvent(view, viewer.email, over);
      })
      .sort((a, b) => a.startUtc.localeCompare(b.startUtc) || Number(b.isAllDay) - Number(a.isAllDay));
  });
  const next = once(async () => pickNext(await events(), now.getTime()));

  return {
    viewer,
    now,
    eventsWhere,
    meetingsWhere,
    zone,
    day,
    views,
    events,
    next,
    commitments: once(async () => loadCommitments(viewer, now, await day(), await meetingsWhere())),
    chats: once(() => loadChats(viewer, now)),
    mail: once(() => homeMail(viewer.id, now)),
  };
}

/**
 * Actions marked internal are only announced to members of the meeting's
 * organization, as in search. What somebody was given by account they always see.
 */
export const readableActions = (userId: string): Prisma.MeetingActionWhereInput => ({
  OR: [{ visibility: { not: "internal" } }, { meetingRecord: { organization: { memberships: { some: { userId } } } } }],
});

export const keyOf = (view: Pick<CalendarEventView, "id" | "occurrenceStartUtc">) => `${view.id}:${new Date(view.occurrenceStartUtc).toISOString()}`;

function toEvent(view: CalendarEventView, email: string, over: boolean): HomeEvent {
  const range = view.isAllDay ? allDayRange(new Date(view.startUtc), new Date(view.endUtc), view.timeZone) : null;
  const days = range && { from: range.startKey, to: range.endKey };
  return {
    key: keyOf(view),
    id: view.id,
    title: view.title,
    startUtc: view.startUtc,
    endUtc: view.endUtc,
    isAllDay: view.isAllDay,
    days,
    href: view.meetingRecordId && !view.isRecurring ? `/meetings/${view.meetingRecordId}` : eventHref(view.id, view.occurrenceStartUtc),
    joinHref:
      view.videoProvider === "meetingos" && view.meetingRecordId
        ? `/meetings/join/${view.meetingRecordId}`
        : view.videoUrl && /^https:\/\//i.test(view.videoUrl)
          ? view.videoUrl
          : null,
    meetingRecordId: view.meetingRecordId,
    myRsvp: view.myRsvp,
    isOwner: view.access === "owner",
    organizerName: view.organizerName,
    others: view.participants.filter((person) => person.emailAddress.toLowerCase() !== email).length,
    tentative: view.status === "tentative",
    over,
  };
}

/* ─── Commitments ───────────────────────────────────────────────────────── */

const levelOf = (value: string): Level => (value === "urgent" || value === "high" || value === "low" ? value : "normal");

async function loadCommitments(viewer: HomeViewer, now: Date, day: { start: Date; end: Date }, visible: Prisma.MeetingRecordWhereInput): Promise<Commitment[]> {
  const since = new Date(now.getTime() - COMPLETED_DAYS * DAY);
  const [mine, followUps] = await Promise.all([
    prisma.meetingAction.findMany({
      where: {
        meetingRecord: visible,
        AND: [
          { OR: [{ ownerId: viewer.id }, { ownerId: null, ownerName: sameName(viewer.name), AND: [readableActions(viewer.id)] }] },
          { OR: [{ status: { in: ["proposed", "assigned", "accepted", "blocked"] } }, { status: "completed", completedAt: { gte: since } }] },
        ],
      },
      select: {
        id: true, title: true, ownerId: true, creatorId: true, dueAt: true, priority: true, status: true, source: true, completedAt: true, meetingRecordId: true,
        meetingRecord: { select: { title: true, userId: true } },
      },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
      take: 100,
    }),
    prisma.followUp.findMany({
      where: { userId: viewer.id, OR: [{ status: { in: ["open", "snoozed"] } }, { status: "done", completedAt: { gte: since } }] },
      select: {
        id: true, title: true, origin: true, direction: true, dueAt: true, status: true, snoozedUntil: true, completedAt: true, conversationId: true, contactId: true,
        contact: { select: { name: true } },
      },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
      take: 100,
    }),
  ]);
  const actions = await withoutNamesakes(viewer, mine);

  const items: Commitment[] = actions.map((action) => {
    const owned = action.ownerId === viewer.id;
    const hosts = action.meetingRecord.userId === viewer.id;
    const open = action.status !== "completed";
    // What the assistant heard is a proposal until a person takes it on.
    const proposal = action.status === "proposed";
    return {
      key: `meeting-action:${action.id}`,
      source: "meeting-action",
      title: action.title,
      from: action.meetingRecord.title,
      href: `/meetings/${action.meetingRecordId}?tab=actions`,
      dueAt: action.dueAt?.toISOString() ?? null,
      level: levelOf(action.priority),
      status: action.status,
      group: groupOf({ dueAt: action.dueAt, status: action.status, dayStart: day.start, dayEnd: day.end }),
      suggested: proposal && action.source === "assistant",
      // Nobody has to accept what they gave themselves.
      needsAccept: (owned || hosts) && (proposal || (action.status === "assigned" && action.creatorId !== viewer.id)),
      completedAt: action.completedAt?.toISOString() ?? null,
      can: { complete: open && !proposal && (owned || hosts), reschedule: open && (owned || hosts), snooze: false, reopen: !open && (owned || hosts) },
    };
  });

  for (const row of followUps) {
    // A snooze that ran out is open again.
    const status = row.status === "snoozed" && row.snoozedUntil && row.snoozedUntil <= now ? "open" : row.status;
    const suggested = row.origin === "ai-suggested";
    const theirs = row.direction !== "mine";
    const open = status !== "done";
    items.push({
      key: `follow-up:${row.id}`,
      source: "follow-up",
      title: row.title,
      from: row.contact?.name ?? (row.conversationId ? "From your inbox" : "Your reminder"),
      href: row.contactId ? `/people/${row.contactId}?tab=commitments` : row.conversationId ? `/inbox?conversation=${row.conversationId}` : "/inbox?view=follow-ups",
      dueAt: row.dueAt?.toISOString() ?? null,
      level: "normal",
      status,
      group: suggested && open ? "waiting" : theirs && open ? "others" : groupOf({ dueAt: row.dueAt, status, dayStart: day.start, dayEnd: day.end }),
      suggested: suggested && open,
      needsAccept: false,
      completedAt: row.completedAt?.toISOString() ?? null,
      can: { complete: open && !suggested, reschedule: open && !suggested, snooze: status === "open" && !suggested, reopen: false },
    });
  }
  return items;
}

/**
 * An action can name its owner without an account. It is the viewer's if the
 * name is theirs, unless somebody else in that meeting has the same name.
 */
async function withoutNamesakes<T extends { ownerId: string | null; meetingRecordId: string }>(viewer: HomeViewer, actions: T[]): Promise<T[]> {
  const ids = [...new Set(actions.filter((action) => action.ownerId === null).map((action) => action.meetingRecordId))];
  if (ids.length === 0) return actions;
  const name = sameName(viewer.name);
  const [seats, invited] = await Promise.all([
    prisma.meetingParticipant.findMany({
      where: { name, meetingRoom: { meetingRecordId: { in: ids } }, OR: [{ userId: null }, { userId: { not: viewer.id } }] },
      select: { meetingRoom: { select: { meetingRecordId: true } } },
    }),
    prisma.calendarEvent.findMany({
      where: { meetingRecord: { id: { in: ids } }, participants: { some: { name, NOT: { emailAddress: viewer.email } } } },
      select: { meetingRecord: { select: { id: true } } },
    }),
  ]);
  const unclear = new Set([...seats.map((seat) => seat.meetingRoom.meetingRecordId), ...invited.map((event) => event.meetingRecord?.id)]);
  return actions.filter((action) => action.ownerId !== null || !unclear.has(action.meetingRecordId));
}

/* ─── Conversations ─────────────────────────────────────────────────────── */

/**
 * The same list Communicate shows, through its own access rules. Read
 * conversations that have been silent for two weeks are left out in the
 * database, so a long history costs nothing here.
 */
async function loadChats(viewer: HomeViewer, now: Date): Promise<ChatRow[]> {
  const recent = new Date(now.getTime() - 14 * DAY);
  const rows = await summaries(
    viewer.id,
    Prisma.sql`s."id" IS NOT NULL AND s."archivedAt" IS NULL AND c."archivedAt" IS NULL
      AND (c."organizationId" = ${viewer.organization.id} OR om."id" IS NULL)
      AND (c."lastSeq" > s."lastReadSeq" OR s."markedUnread" OR c."lastMessageAt" > ${recent})`,
  );
  return rows.flatMap((row) =>
    row.last
      ? [
          {
            id: row.id,
            kind: row.kind,
            visibility: row.visibility,
            category: row.category,
            title: row.title,
            imageUrl: row.imageUrl,
            people: row.people,
            organizationName: row.organizationName,
            asGuest: row.asGuest,
            sender: row.last.senderName,
            preview: row.last.preview,
            at: row.last.at,
            unread: row.unread || (row.markedUnread ? 1 : 0),
            mentions: row.mentions,
            quiet: row.mutedUntil !== null || row.notify === "none",
          },
        ]
      : [],
  );
}
