/**
 * Lean busy-interval loading with recurrence expansion — shared by calendar
 * queries (plain client) and the booking transaction (tx client), so the
 * conflict check inside a booking always reads live state.
 */

import type { Prisma, PrismaClient } from "@prisma/client";
import { decodeRecurrence, expandSeries } from "./recurrence";
import { dayKeyInZone } from "@/lib/calendar/tz";

type Tx = Prisma.TransactionClient | PrismaClient;

export interface BusyRow {
  startUtc: Date;
  endUtc: Date;
  title: string;
  showAs: string;
}

/**
 * Busy intervals for a user in a range: confirmed/tentative events marked
 * busy (all calendars), series expanded, exceptions applied.
 */
export async function loadBusyIntervals(
  tx: Tx,
  userId: string,
  rangeStart: Date,
  rangeEnd: Date,
  excludeEventIds: string[] = [],
): Promise<BusyRow[]> {
  const rows = await tx.calendarEvent.findMany({
    where: {
      ownerUserId: userId,
      deletedAt: null,
      status: { in: ["confirmed", "tentative"] },
      showAs: "busy",
      isAllDay: false,
      id: excludeEventIds.length ? { notIn: excludeEventIds } : undefined,
      OR: [
        { AND: [{ recurrenceFreq: null }, { startUtc: { lte: rangeEnd } }, { endUtc: { gte: rangeStart } }] },
        { recurrenceFreq: { not: null }, startUtc: { lte: rangeEnd } },
      ],
    },
    select: {
      id: true,
      title: true,
      startUtc: true,
      endUtc: true,
      timeZone: true,
      showAs: true,
      recurrenceFreq: true,
      recurrenceInterval: true,
      recurrenceByDay: true,
      recurrenceCount: true,
      recurrenceUntil: true,
    },
  });

  const seriesIds = rows.filter((row) => row.recurrenceFreq).map((row) => row.id);
  const exceptions = seriesIds.length
    ? await tx.eventException.findMany({ where: { seriesEventId: { in: seriesIds } } })
    : [];
  const exceptionsBySeries = new Map<string, { occurrenceStartUtc: Date; kind: string; patchJson: string }[]>();
  for (const exception of exceptions) {
    const list = exceptionsBySeries.get(exception.seriesEventId) ?? [];
    list.push({
      occurrenceStartUtc: exception.occurrenceStartUtc,
      kind: exception.kind,
      patchJson: exception.patchJson,
    });
    exceptionsBySeries.set(exception.seriesEventId, list);
  }

  const busy: BusyRow[] = [];
  for (const row of rows) {
    const spec = decodeRecurrence(row);
    if (!spec) {
      busy.push({ startUtc: row.startUtc, endUtc: row.endUtc, title: row.title, showAs: row.showAs });
      continue;
    }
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
      const patch = exception ? JSON.parse(exception.patchJson) : {};
      const start = patch.startUtc ? new Date(patch.startUtc) : occurrence.startUtc;
      const end = patch.endUtc
        ? new Date(patch.endUtc)
        : new Date(occurrence.startUtc.getTime() + occurrence.durationMs);
      if (start <= rangeEnd && end >= rangeStart) {
        busy.push({ startUtc: start, endUtc: end, title: patch.title ?? row.title, showAs: row.showAs });
      }
    }
  }
  return busy;
}
