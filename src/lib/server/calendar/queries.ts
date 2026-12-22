/**
 * Calendar read queries — range loading with recurrence expansion, event
 * detail, search, upcoming digests, and permission-aware free/busy.
 *
 * Every query scopes by ownerUserId first; cross-member reads are possible
 * only through the redacted free/busy helpers, never through these paths.
 */

import type {
  BusyInterval,
  CalendarEventView,
  CalendarListEntry,
  ParticipantView,
} from "@/lib/calendar/model";
import { ownedEventsWhere } from "@/lib/server/tenant";
import type {
  CalendarEvent,
  EventException,
  EventParticipant,
  EventReminder,
} from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { decodeRecurrence, expandSeries, type OccurrencePatch } from "./recurrence";
import { dayKeyInZone } from "@/lib/calendar/tz";

const eventInclude = {
  participants: true,
  reminders: true,
  calendar: { include: { account: true } },
  conversation: { select: { subject: true } },
  meetingRecord: { select: { id: true } },
  bookings: { where: { status: "confirmed" }, select: { id: true }, take: 1 },
} as const;

type EventRow = CalendarEvent & {
  participants: EventParticipant[];
  reminders: EventReminder[];
  calendar: {
    displayName: string;
    account: { displayName: string; isDevelopment: boolean };
  } | null;
  conversation: { subject: string } | null;
  meetingRecord: { id: string } | null;
  bookings: { id: string }[];
};

function toParticipantView(row: EventParticipant): ParticipantView {
  return {
    emailAddress: row.emailAddress,
    name: row.name,
    role: row.role as ParticipantView["role"],
    rsvp: row.rsvp as ParticipantView["rsvp"],
    rsvpSource: row.rsvpSource as ParticipantView["rsvpSource"],
  };
}

function baseView(row: EventRow, occurrenceStartUtc: Date, overrides: Partial<CalendarEventView>): CalendarEventView {
  const organizer = row.participants.find((participant) => participant.role === "organizer");
  return {
    id: row.id,
    occurrenceStartUtc: occurrenceStartUtc.toISOString(),
    startUtc: row.startUtc.toISOString(),
    endUtc: row.endUtc.toISOString(),
    title: row.title,
    description: row.description,
    location: row.location,
    meetingKind: row.meetingKind as CalendarEventView["meetingKind"],
    videoProvider: row.videoProvider as CalendarEventView["videoProvider"],
    videoUrl: row.videoUrl ?? null,
    isAllDay: row.isAllDay,
    timeZone: row.timeZone,
    showAs: row.showAs as CalendarEventView["showAs"],
    status: row.status as CalendarEventView["status"],
    visibility: row.visibility as CalendarEventView["visibility"],
    provider: row.provider as CalendarEventView["provider"],
    source: row.source as CalendarEventView["source"],
    calendarId: row.calendarId,
    calendarName: row.calendar?.displayName ?? null,
    accountName: row.calendar?.account?.displayName ?? null,
    isDevelopment: row.calendar?.account?.isDevelopment ?? false,
    isRecurring: row.recurrenceFreq !== null,
    isException: false,
    hasExceptions: false,
    conversationId: row.conversationId,
    conversationSubject: row.conversation?.subject ?? null,
    meetingRecordId: row.meetingRecord?.id ?? null,
    bookingId: row.bookings[0]?.id ?? null,
    organizerName: organizer?.name ?? null,
    organizerEmail: organizer?.emailAddress ?? null,
    participants: row.participants.map(toParticipantView),
    reminders: row.reminders.map((reminder) => ({
      id: reminder.id,
      kind: reminder.kind as "minutes-before" | "at-start",
      minutesBefore: reminder.minutesBefore,
      dueAt: reminder.dueAt.toISOString(),
      deliveredAt: reminder.deliveredAt?.toISOString() ?? null,
    })),
    ...overrides,
  };
}

async function fetchRows(userId: string, rangeStart: Date, rangeEnd: Date): Promise<EventRow[]> {
  const rows = (await prisma.calendarEvent.findMany({
    where: {
      ...ownedEventsWhere(userId),
      deletedAt: null,
      status: { not: "cancelled" },
      OR: [
        { AND: [{ recurrenceFreq: null }, { startUtc: { lte: rangeEnd } }, { endUtc: { gte: rangeStart } }] },
        { recurrenceFreq: { not: null }, startUtc: { lte: rangeEnd } },
      ],
    },
    include: eventInclude,
    orderBy: { startUtc: "asc" },
  })) as unknown as EventRow[];
  return rows;
}

/**
 * All occurrences overlapping the range, series expanded and exception
 * patches applied. Pure read; callers filter by visible calendars.
 */
export async function getRangeOccurrences(
  userId: string,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<CalendarEventView[]> {
  const rows = await fetchRows(userId, rangeStart, rangeEnd);
  const seriesIds = rows.filter((row) => row.recurrenceFreq).map((row) => row.id);
  const exceptions = seriesIds.length
    ? await prisma.eventException.findMany({ where: { seriesEventId: { in: seriesIds } } })
    : [];
  const exceptionsBySeries = new Map<string, EventException[]>();
  for (const exception of exceptions) {
    const list = exceptionsBySeries.get(exception.seriesEventId) ?? [];
    list.push(exception);
    exceptionsBySeries.set(exception.seriesEventId, list);
  }

  const views: CalendarEventView[] = [];
  for (const row of rows) {
    const spec = decodeRecurrence(row);
    if (!spec) {
      views.push(baseView(row, row.startUtc, {}));
      continue;
    }

    // Skip series that provably ended before the range.
    if (row.recurrenceUntil) {
      const rangeStartKey = dayKeyInZone(rangeStart, row.timeZone);
      if (row.recurrenceUntil < rangeStartKey) continue;
    }

    const rowExceptions = exceptionsBySeries.get(row.id) ?? [];
    const occurrences = expandSeries(
      { startUtc: row.startUtc, endUtc: row.endUtc, timeZone: row.timeZone, recurrence: spec },
      rangeStart,
      rangeEnd,
    );
    for (const occurrence of occurrences) {
      const exception = rowExceptions.find(
        (candidate) => candidate.occurrenceStartUtc.getTime() === occurrence.startUtc.getTime(),
      );
      if (exception?.kind === "cancelled") continue;

      const patch: OccurrencePatch = exception ? JSON.parse(exception.patchJson) : {};
      const patchedStart = patch.startUtc ? new Date(patch.startUtc) : occurrence.startUtc;
      const patchedEnd = patch.endUtc
        ? new Date(patch.endUtc)
        : new Date(occurrence.startUtc.getTime() + occurrence.durationMs);
      const view = baseView(row, occurrence.startUtc, {
        startUtc: patchedStart.toISOString(),
        endUtc: patchedEnd.toISOString(),
        title: patch.title ?? row.title,
        location: patch.location ?? row.location,
        description: patch.description ?? row.description,
        isException: Boolean(exception),
        hasExceptions: rowExceptions.length > 0,
      });
      views.push(view);
    }
  }

  views.sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  return views;
}

/** The user's calendars (internal + connected accounts) for the sidebar. */
export async function getCalendarList(userId: string): Promise<CalendarListEntry[]> {
  const accounts = await prisma.calendarAccount.findMany({
    where: { userId, status: { not: "disconnected" } },
    include: { calendars: true },
    orderBy: { createdAt: "asc" },
  });
  const entries: CalendarListEntry[] = [
    {
      id: null,
      accountId: "internal",
      accountProvider: "meetingos",
      accountName: "MeetingOS",
      displayName: "Personal calendar",
      colorToken: "brand",
      isPrimary: true,
      isHidden: false,
      isWritable: true,
      isDevelopment: false,
      lastSyncedAt: null,
      syncStatus: "idle",
    },
  ];
  for (const account of accounts) {
    const calendars = account.calendars.length
      ? account.calendars
      : [
          {
            id: "",
            externalCalendarId: "primary",
            displayName: account.displayName,
            isHidden: false,
            isPrimary: true,
            lastSyncedAt: account.lastSyncAt,
          },
        ];
    for (const calendar of calendars) {
      entries.push({
        id: calendar.id || null,
        accountId: account.id,
        accountProvider: account.provider as CalendarListEntry["accountProvider"],
        accountName: account.displayName,
        displayName: calendar.displayName,
        colorToken: "brand",
        isPrimary: calendar.isPrimary,
        isHidden: calendar.isHidden,
        isWritable: true,
        isDevelopment: account.isDevelopment,
        lastSyncedAt: (calendar.lastSyncedAt ?? account.lastSyncAt)?.toISOString() ?? null,
        syncStatus: account.status,
      });
    }
  }
  return entries;
}

/** Full event detail (owner scope). `occurrenceStartUtc` selects a series occurrence. */
export async function getEventDetail(userId: string, eventId: string): Promise<CalendarEventView | null> {
  const row = (await prisma.calendarEvent.findFirst({
    where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null },
    include: eventInclude,
  })) as unknown as EventRow | null;
  if (!row) return null;
  return baseView(row, row.startUtc, {});
}

/** Upcoming occurrences from a point in time (Home, agenda, notifications). */
export async function getUpcomingOccurrences(
  userId: string,
  fromUtc: Date,
  limit: number,
): Promise<CalendarEventView[]> {
  const horizon = new Date(fromUtc.getTime() + 60 * 86_400_000);
  const views = await getRangeOccurrences(userId, fromUtc, horizon);
  return views.filter((view) => new Date(view.endUtc) >= fromUtc).slice(0, limit);
}

/** Text search across the user's events (title, location, description, participants). */
export async function searchEvents(userId: string, query: string, limit = 20): Promise<CalendarEventView[]> {
  const term = query.trim();
  if (term.length < 2) return [];
  const rows = (await prisma.calendarEvent.findMany({
    where: {
      ...ownedEventsWhere(userId),
      deletedAt: null,
      status: { not: "cancelled" },
      OR: [
        { title: { contains: term, mode: "insensitive" } },
        { location: { contains: term, mode: "insensitive" } },
        { description: { contains: term, mode: "insensitive" } },
        { participants: { some: { OR: [{ name: { contains: term, mode: "insensitive" } }, { emailAddress: { contains: term, mode: "insensitive" } }] } } },
      ],
    },
    include: eventInclude,
    orderBy: { startUtc: "asc" },
    take: limit * 3,
  })) as unknown as EventRow[];
  return rows.slice(0, limit).map((row) => baseView(row, row.startUtc, {}));
}

/**
 * Busy intervals for the availability engine: the user's own confirmed and
 * tentative events marked "busy" (all calendars, including synced externals).
 */
export async function getBusyIntervals(userId: string, rangeStart: Date, rangeEnd: Date): Promise<BusyInterval[]> {
  const views = await getRangeOccurrences(userId, rangeStart, rangeEnd);
  return views
    .filter((view) => view.showAs === "busy" && view.status !== "cancelled" && !view.isAllDay)
    .map((view) => ({
      startUtc: view.startUtc,
      endUtc: view.endUtc,
      showAs: view.showAs,
      visibility: view.visibility,
    }));
}

/**
 * Redacted free/busy of other organization members — intervals only, never
 * titles, attendees, or private events. Used by team scheduling lookups.
 */
export async function getSharedBusyIntervals(
  requesterId: string,
  targetUserIds: string[],
  rangeStart: Date,
  rangeEnd: Date,
): Promise<{ userId: string; intervals: BusyInterval[] }[]> {
  const requesterMembership = await prisma.membership.findFirst({ where: { userId: requesterId } });
  if (!requesterMembership) return [];

  const targets = [...new Set(targetUserIds)].filter((id) => id !== requesterId);
  if (targets.length === 0) return [];

  const memberships = await prisma.membership.findMany({
    where: { userId: { in: targets }, organizationId: requesterMembership.organizationId },
    select: { userId: true },
  });
  const authorizedIds = new Set(memberships.map((membership) => membership.userId));

  const results: { userId: string; intervals: BusyInterval[] }[] = [];
  for (const targetId of targets) {
    if (!authorizedIds.has(targetId)) continue;
    const views = await getRangeOccurrences(targetId, rangeStart, rangeEnd);
    results.push({
      userId: targetId,
      intervals: views
        .filter((view) => view.showAs === "busy" && view.status !== "cancelled" && view.visibility !== "private" && !view.isAllDay)
        .map((view) => ({
          startUtc: view.startUtc,
          endUtc: view.endUtc,
          showAs: view.showAs,
          visibility: view.visibility,
        })),
    });
  }
  return results;
}

/** Overlapping busy-event pairs inside a window — the conflict assistant's data. */
export async function getConflicts(
  userId: string,
  rangeStart: Date,
  rangeEnd: Date,
): Promise<{ a: CalendarEventView; b: CalendarEventView; overlapStartUtc: string; overlapEndUtc: string }[]> {
  const views = (await getRangeOccurrences(userId, rangeStart, rangeEnd)).filter(
    (view) => view.showAs === "busy" && view.status !== "cancelled" && !view.isAllDay,
  );
  const conflicts: { a: CalendarEventView; b: CalendarEventView; overlapStartUtc: string; overlapEndUtc: string }[] = [];
  for (let i = 0; i < views.length; i += 1) {
    for (let j = i + 1; j < views.length; j += 1) {
      const a = views[i]!;
      const b = views[j]!;
      const start = Math.max(new Date(a.startUtc).getTime(), new Date(b.startUtc).getTime());
      const end = Math.min(new Date(a.endUtc).getTime(), new Date(b.endUtc).getTime());
      if (start < end) {
        conflicts.push({
          a,
          b,
          overlapStartUtc: new Date(start).toISOString(),
          overlapEndUtc: new Date(end).toISOString(),
        });
      }
      // Views are sorted by start; once b starts after a ends, no later j overlaps.
      if (new Date(b.startUtc) >= new Date(a.endUtc)) break;
    }
  }
  return conflicts;
}
