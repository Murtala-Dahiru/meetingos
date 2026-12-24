import type { Prisma } from "@prisma/client";
import type {
  BusyInterval,
  CalendarEventView,
  CalendarListEntry,
  InviteStatus,
  ParticipantView,
  RsvpState,
  SyncState,
} from "@/lib/calendar/model";
import { prisma } from "@/lib/server/db";
import { eventIdsWith } from "@/lib/server/invited-to";
import { loadBusyIntervals } from "./busy";
import { expandRows, rangeWhere, type Occurrence } from "./occurrences";
import { decodeRecurrence } from "./recurrence";

/**
 * Calendar reads. A person sees events they own (in organizations they still
 * belong to) and meetings they are invited to. A guest's view leaves out what
 * belongs to the organizer: the linked conversation, reminders, sync state
 * and booking. Colleagues only ever get busy intervals, and only from members
 * who chose to share them.
 */

const eventInclude = {
  participants: { orderBy: { emailAddress: "asc" } },
  reminders: true,
  exceptions: true,
  mappings: { where: { direction: "push" }, select: { status: true, lastError: true } },
  calendar: { select: { id: true, displayName: true, colorToken: true, isWritable: true, account: { select: { displayName: true, isDevelopment: true } } } },
  conversation: { select: { subject: true } },
  meetingRecord: { select: { id: true, agendaJson: true, agendaItems: { select: { title: true }, orderBy: { position: "asc" } } } },
  bookings: { where: { status: "confirmed" }, select: { id: true }, take: 1 },
} satisfies Prisma.CalendarEventInclude;

type EventRow = Prisma.CalendarEventGetPayload<{ include: typeof eventInclude }>;

/**
 * Events with everything `toView` needs. An `include` would fetch each
 * relation after the other, each a round trip to the database; asked by the
 * event's own condition they can all be fetched at once.
 */
async function loadEvents(where: Prisma.CalendarEventWhereInput): Promise<EventRow[]> {
  const of = { event: where };
  const [rows, participants, reminders, exceptions, mappings, records, bookings] = await Promise.all([
    prisma.calendarEvent.findMany({ where, include: { calendar: eventInclude.calendar, conversation: eventInclude.conversation } }),
    prisma.eventParticipant.findMany({ where: of, ...eventInclude.participants }),
    prisma.eventReminder.findMany({ where: of }),
    prisma.eventException.findMany({ where: { seriesEvent: where } }),
    prisma.calendarProviderMapping.findMany({ where: { ...of, ...eventInclude.mappings.where }, select: { eventId: true, ...eventInclude.mappings.select } }),
    prisma.meetingRecord.findMany({ where: { calendarEvent: where }, select: { calendarEventId: true, ...eventInclude.meetingRecord.select } }),
    prisma.booking.findMany({ where: { ...of, ...eventInclude.bookings.where }, select: { eventId: true, id: true } }),
  ]);
  const group = <T,>(items: T[], key: (item: T) => string | null) => {
    const map = new Map<string, T[]>();
    for (const item of items) {
      const id = key(item);
      if (id) map.set(id, [...(map.get(id) ?? []), item]);
    }
    return (id: string) => map.get(id) ?? [];
  };
  const participantsOf = group(participants, (item) => item.eventId);
  const remindersOf = group(reminders, (item) => item.eventId);
  const exceptionsBy = group(exceptions, (item) => item.seriesEventId);
  const mappingsOf = group(mappings, (item) => item.eventId);
  const recordOf = group(records, (item) => item.calendarEventId);
  const bookingsOf = group(bookings, (item) => item.eventId);
  return rows.map((row) => ({
    ...row,
    participants: participantsOf(row.id),
    reminders: remindersOf(row.id),
    exceptions: exceptionsBy(row.id),
    mappings: mappingsOf(row.id),
    meetingRecord: recordOf(row.id)[0] ?? null,
    bookings: bookingsOf(row.id).slice(0, 1),
  }));
}

export async function visibleEventsWhere(userId: string, email: string): Promise<Prisma.CalendarEventWhereInput> {
  const invited = await eventIdsWith(email);
  return {
    deletedAt: null,
    OR: [
      { ownerUserId: userId, organization: { memberships: { some: { userId } } } },
      {
        ownerUserId: { not: userId },
        source: { not: "sync" },
        id: { in: invited },
        // A draft stays with its author until it is confirmed or sent out.
        OR: [
          { status: { not: "tentative" } },
          { participants: { some: { emailAddress: email, inviteStatus: { not: "none" } } } },
        ],
      },
    ],
  };
}

async function emailOf(userId: string): Promise<string> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  return user?.email.toLowerCase() ?? "";
}

function agendaOf(row: EventRow): string[] {
  const record = row.meetingRecord;
  if (!record) return [];
  if (record.agendaItems.length > 0) return record.agendaItems.map((item) => item.title);
  try {
    return JSON.parse(record.agendaJson) as string[];
  } catch {
    return [];
  }
}

function toView(viewer: { id: string; email: string }, item: Occurrence<EventRow>): CalendarEventView {
  const { row, patch } = item;
  const owner = row.ownerUserId === viewer.id;
  const organizer = row.participants.find((participant) => participant.role === "organizer");
  const mine = row.participants.find((participant) => participant.emailAddress.toLowerCase() === viewer.email);
  const mapping = owner ? row.mappings[0] : undefined;
  const participants: ParticipantView[] = row.participants.map((participant) => ({
    emailAddress: participant.emailAddress,
    name: participant.name,
    role: participant.role as ParticipantView["role"],
    rsvp: participant.rsvp as RsvpState,
    rsvpSource: participant.rsvpSource as ParticipantView["rsvpSource"],
    inviteStatus: owner ? (participant.inviteStatus as InviteStatus) : "none",
  }));
  return {
    id: row.id,
    access: owner ? "owner" : "guest",
    canEdit: owner && (row.calendar?.isWritable ?? true),
    myRsvp: mine && mine.role !== "organizer" ? (mine.rsvp as RsvpState) : null,
    colorToken: owner ? (row.calendar?.colorToken ?? "brand") : "invited",
    recurrence: decodeRecurrence(row),
    isProviderInstance: row.providerSeriesId !== null,
    sync: mapping ? { state: mapping.status as SyncState, message: mapping.lastError } : null,
    agenda: agendaOf(row),
    occurrenceStartUtc: item.occurrenceStartUtc.toISOString(),
    startUtc: item.startUtc.toISOString(),
    endUtc: item.endUtc.toISOString(),
    title: patch.title ?? row.title,
    description: patch.description ?? row.description,
    location: patch.location ?? row.location,
    meetingKind: row.meetingKind as CalendarEventView["meetingKind"],
    videoProvider: row.videoProvider as CalendarEventView["videoProvider"],
    videoUrl: patch.videoUrl !== undefined ? patch.videoUrl : row.videoUrl,
    isAllDay: row.isAllDay,
    timeZone: row.timeZone,
    showAs: row.showAs as CalendarEventView["showAs"],
    status: row.status as CalendarEventView["status"],
    visibility: row.visibility as CalendarEventView["visibility"],
    provider: row.provider as CalendarEventView["provider"],
    source: row.source as CalendarEventView["source"],
    calendarId: owner ? row.calendarId : null,
    calendarName: owner ? (row.calendar?.displayName ?? null) : null,
    accountName: owner ? (row.calendar?.account.displayName ?? null) : null,
    isDevelopment: row.calendar?.account.isDevelopment ?? false,
    isRecurring: row.recurrenceFreq !== null || row.providerSeriesId !== null,
    isException: item.isException,
    hasExceptions: row.exceptions.length > 0,
    conversationId: owner ? row.conversationId : null,
    conversationSubject: owner ? (row.conversation?.subject ?? null) : null,
    meetingRecordId: row.meetingRecord?.id ?? null,
    bookingId: owner ? (row.bookings[0]?.id ?? null) : null,
    organizerName: organizer?.name ?? null,
    organizerEmail: organizer?.emailAddress ?? null,
    participants,
    reminders: owner
      ? row.reminders.map((reminder) => ({
          id: reminder.id,
          kind: reminder.kind as "minutes-before" | "at-start",
          minutesBefore: reminder.minutesBefore,
          dueAt: reminder.dueAt.toISOString(),
          deliveredAt: reminder.deliveredAt?.toISOString() ?? null,
        }))
      : [],
  };
}

const exceptionsOf = (rows: EventRow[]) => rows.flatMap((row) => row.exceptions);

/** Every occurrence that touches the range, soonest first. */
export async function getRangeOccurrences(
  userId: string,
  rangeStart: Date,
  rangeEnd: Date,
  /** The user's address when the caller has it, to save looking it up. */
  email?: string,
): Promise<CalendarEventView[]> {
  const viewer = { id: userId, email: email?.toLowerCase() ?? (await emailOf(userId)) };
  const rows = await loadEvents({
    AND: [await visibleEventsWhere(userId, viewer.email), { OR: rangeWhere(rangeStart, rangeEnd) }],
    status: { not: "cancelled" },
  });
  return expandRows(rows, exceptionsOf(rows), rangeStart, rangeEnd).map((item) => toView(viewer, item));
}

/** The user's calendars: the built-in one, then connected accounts. */
export async function getCalendars(userId: string): Promise<{ calendars: CalendarListEntry[]; accounts: CalendarAccountView[] }> {
  const accounts = await prisma.calendarAccount.findMany({
    where: { userId, status: { not: "disconnected" } },
    include: { calendars: { orderBy: [{ isPrimary: "desc" }, { displayName: "asc" }] } },
    orderBy: { createdAt: "asc" },
  });
  const calendars: CalendarListEntry[] = [
    {
      id: null,
      accountId: "internal",
      accountProvider: "meetingos",
      accountName: "MeetingOS",
      displayName: "MeetingOS",
      colorToken: "brand",
      isPrimary: true,
      isHidden: false,
      isWritable: true,
      isDevelopment: false,
      lastSyncedAt: null,
      syncStatus: "connected",
    },
    ...accounts.flatMap((account) =>
      account.calendars.map((calendar) => ({
        id: calendar.id,
        accountId: account.id,
        accountProvider: account.provider as CalendarListEntry["accountProvider"],
        accountName: account.emailAddress,
        displayName: calendar.displayName,
        colorToken: calendar.colorToken,
        isPrimary: calendar.isPrimary,
        isHidden: calendar.isHidden,
        isWritable: calendar.isWritable,
        isDevelopment: account.isDevelopment,
        lastSyncedAt: calendar.lastSyncedAt?.toISOString() ?? null,
        syncStatus: account.status,
      })),
    ),
  ];
  return { calendars, accounts: toAccountViews(accounts) };
}

/** One event, or one occurrence of a series. Null when the viewer has no access. */
export async function getEventDetail(
  userId: string,
  eventId: string,
  occurrenceStartUtc?: string | null,
  email?: string,
): Promise<CalendarEventView | null> {
  const viewer = { id: userId, email: email?.toLowerCase() ?? (await emailOf(userId)) };
  const [row] = await loadEvents({ AND: [await visibleEventsWhere(userId, viewer.email), { id: eventId }] });
  if (!row) return null;
  const asStored: Occurrence<EventRow> = {
    row,
    occurrenceStartUtc: row.startUtc,
    startUtc: row.startUtc,
    endUtc: row.endUtc,
    patch: {},
    isException: false,
  };
  if (!row.recurrenceFreq) return toView(viewer, asStored);

  const wanted = occurrenceStartUtc ? new Date(occurrenceStartUtc).getTime() : null;
  if (wanted !== null && !Number.isNaN(wanted)) {
    const exception = row.exceptions.find((item) => item.occurrenceStartUtc.getTime() === wanted);
    const moved = exception ? /"startUtc":"([^"]+)"/.exec(exception.patchJson)?.[1] : null;
    const around = moved ? Date.parse(moved) : wanted;
    const found = expandRows([row], row.exceptions, new Date(around), new Date(around + 1)).find(
      (item) => item.occurrenceStartUtc.getTime() === wanted,
    );
    if (found) return toView(viewer, found);
    return null;
  }
  // Without an address, a series opens at its next occurrence.
  const now = new Date();
  const next = expandRows([row], row.exceptions, now, new Date(now.getTime() + 400 * 86_400_000))[0];
  return toView(viewer, next ?? asStored);
}

export async function getUpcomingOccurrences(userId: string, fromUtc: Date, limit: number): Promise<CalendarEventView[]> {
  const views = await getRangeOccurrences(userId, fromUtc, new Date(fromUtc.getTime() + 60 * 86_400_000));
  return views.slice(0, limit);
}

/** Finds events by title, place, notes or person. Upcoming first, then recent. */
export async function searchEvents(userId: string, query: string, limit = 20): Promise<CalendarEventView[]> {
  const term = query.trim().slice(0, 120);
  if (term.length < 2) return [];
  const viewer = { id: userId, email: await emailOf(userId) };
  const contains = { contains: term, mode: "insensitive" as const };
  const now = new Date();
  const visible = await visibleEventsWhere(userId, viewer.email);
  const matching = (side: Prisma.CalendarEventWhereInput, order: "asc" | "desc") =>
    prisma.calendarEvent.findMany({
      where: {
        AND: [
          visible,
          side,
          {
            OR: [
              { title: contains },
              { location: contains },
              { description: contains },
              { participants: { some: { OR: [{ name: contains }, { emailAddress: contains }] } } },
            ],
          },
        ],
        status: { not: "cancelled" },
      },
      include: eventInclude,
      orderBy: { startUtc: order },
      take: limit,
    });
  const [ahead, past] = await Promise.all([
    matching({ OR: [{ endUtc: { gte: now } }, { recurrenceFreq: { not: null } }] }, "asc"),
    matching({ endUtc: { lt: now }, recurrenceFreq: null }, "desc"),
  ]);
  const horizon = new Date(now.getTime() + 400 * 86_400_000);
  const views = [...ahead, ...past].map((row) => {
    const next = row.recurrenceFreq ? expandRows([row], row.exceptions, now, horizon)[0] : undefined;
    return toView(
      viewer,
      next ?? { row, occurrenceStartUtc: row.startUtc, startUtc: row.startUtc, endUtc: row.endUtc, patch: {}, isException: false },
    );
  });
  const upcoming = views.filter((view) => new Date(view.endUtc) >= now).sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  const earlier = views.filter((view) => new Date(view.endUtc) < now).sort((a, b) => b.startUtc.localeCompare(a.startUtc));
  return [...upcoming, ...earlier].slice(0, limit);
}

/**
 * Busy intervals of colleagues. The requester and the colleague must share an
 * organization, and the colleague must have switched sharing on. A private
 * event still shows as busy; its details never leave this function.
 */
export async function getSharedBusyIntervals(
  requesterId: string,
  targetUserIds: string[],
  rangeStart: Date,
  rangeEnd: Date,
): Promise<{ userId: string; timeZone: string; intervals: BusyInterval[] }[]> {
  const targets = [...new Set(targetUserIds)].filter((id) => id !== requesterId);
  if (targets.length === 0) return [];
  const authorized = await prisma.user.findMany({
    where: {
      id: { in: targets },
      schedulingPreference: { shareFreeBusy: true },
      memberships: { some: { organization: { memberships: { some: { userId: requesterId } } } } },
    },
    select: { id: true, schedulingPreference: { select: { timeZone: true } } },
  });
  return Promise.all(
    authorized.map(async (user) => ({
      userId: user.id,
      timeZone: user.schedulingPreference?.timeZone ?? "UTC",
      intervals: (
        await loadBusyIntervals(prisma, user.id, rangeStart, rangeEnd, { dayZone: user.schedulingPreference?.timeZone })
      ).map((interval) => ({
        startUtc: interval.startUtc.toISOString(),
        endUtc: interval.endUtc.toISOString(),
        showAs: "busy" as const,
        visibility: "default" as const,
      })),
    })),
  );
}

export interface ConflictPair {
  a: CalendarEventView;
  b: CalendarEventView;
  overlapStartUtc: string;
  overlapEndUtc: string;
}

/** Commitments that can clash: own busy events and accepted invitations. */
export function isCommitment(view: CalendarEventView): boolean {
  if (view.showAs !== "busy" || view.status === "cancelled" || view.isAllDay) return false;
  return view.myRsvp !== "declined" && (view.access === "owner" || view.myRsvp === "accepted");
}

export function findConflicts(views: CalendarEventView[]): ConflictPair[] {
  const events = views.filter(isCommitment).sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  const pairs: ConflictPair[] = [];
  for (let i = 0; i < events.length; i += 1) {
    const a = events[i]!;
    for (let j = i + 1; j < events.length; j += 1) {
      const b = events[j]!;
      if (b.startUtc >= a.endUtc) break;
      pairs.push({ a, b, overlapStartUtc: b.startUtc, overlapEndUtc: a.endUtc < b.endUtc ? a.endUtc : b.endUtc });
    }
  }
  return pairs;
}

export async function getConflicts(userId: string, rangeStart: Date, rangeEnd: Date): Promise<ConflictPair[]> {
  return findConflicts(await getRangeOccurrences(userId, rangeStart, rangeEnd));
}

export interface CalendarAccountView {
  id: string;
  provider: "google" | "outlook" | "dev";
  emailAddress: string;
  status: string;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  isDevelopment: boolean;
}

type AccountRow = Pick<
  Prisma.CalendarAccountGetPayload<object>,
  "id" | "provider" | "emailAddress" | "status" | "lastSyncAt" | "lastSyncError" | "isDevelopment"
>;

export const toAccountViews = (accounts: AccountRow[]): CalendarAccountView[] =>
  accounts.map((account) => ({
    id: account.id,
    provider: account.provider as CalendarAccountView["provider"],
    emailAddress: account.emailAddress,
    status: account.status,
    lastSyncAt: account.lastSyncAt?.toISOString() ?? null,
    lastSyncError: account.lastSyncError,
    isDevelopment: account.isDevelopment,
  }));
