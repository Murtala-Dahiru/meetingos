import { addDaysInZone, allDayRange, dayKeyMinuteToUtc } from "@/lib/calendar/tz";
import { decodeRecurrence, expandSeries, isOccurrence, type OccurrencePatch } from "./recurrence";

/**
 * Turns stored rows into the occurrences that touch a range. Every reader
 * (calendar, availability, booking, reminders) goes through this function, so
 * a moved or cancelled occurrence means the same thing everywhere.
 *
 * Ranges are half-open: an event ending exactly at `rangeStart` is outside.
 */

export interface OccurrenceRow {
  id: string;
  startUtc: Date;
  endUtc: Date;
  timeZone: string;
  isAllDay: boolean;
  recurrenceFreq: string | null;
  recurrenceInterval: number;
  recurrenceByDay: string | null;
  recurrenceCount: number | null;
  recurrenceUntil: string | null;
}

export interface ExceptionRow {
  seriesEventId: string;
  occurrenceStartUtc: Date;
  kind: string;
  patchJson: string;
}

export interface Occurrence<T extends OccurrenceRow> {
  row: T;
  /** Original series instant: the stable address of this occurrence. */
  occurrenceStartUtc: Date;
  startUtc: Date;
  endUtc: Date;
  patch: OccurrencePatch;
  isException: boolean;
}

export function parsePatch(json: string): OccurrencePatch {
  try {
    return JSON.parse(json) as OccurrencePatch;
  } catch {
    return {};
  }
}

export function expandRows<T extends OccurrenceRow>(
  rows: readonly T[],
  exceptions: readonly ExceptionRow[],
  rangeStart: Date,
  rangeEnd: Date,
): Occurrence<T>[] {
  const bySeries = new Map<string, ExceptionRow[]>();
  for (const exception of exceptions) {
    const list = bySeries.get(exception.seriesEventId);
    if (list) list.push(exception);
    else bySeries.set(exception.seriesEventId, [exception]);
  }

  const result: Occurrence<T>[] = [];
  const touches = (start: Date, end: Date) =>
    start < rangeEnd && (end > rangeStart || (end.getTime() === start.getTime() && start >= rangeStart));

  for (const row of rows) {
    const recurrence = decodeRecurrence(row);
    if (!recurrence) {
      if (touches(row.startUtc, row.endUtc)) {
        result.push({
          row,
          occurrenceStartUtc: row.startUtc,
          startUtc: row.startUtc,
          endUtc: row.endUtc,
          patch: {},
          isException: false,
        });
      }
      continue;
    }

    const series = { startUtc: row.startUtc, endUtc: row.endUtc, timeZone: row.timeZone, recurrence };
    const rowExceptions = new Map(
      (bySeries.get(row.id) ?? []).map((exception) => [exception.occurrenceStartUtc.getTime(), exception]),
    );
    const allDayLength = Math.max(1, Math.round((row.endUtc.getTime() - row.startUtc.getTime()) / 86_400_000));
    const push = (originalStart: Date, durationMs: number) => {
      const exception = rowExceptions.get(originalStart.getTime());
      if (exception?.kind === "cancelled") return;
      const patch = exception ? parsePatch(exception.patchJson) : {};
      const startUtc = patch.startUtc ? new Date(patch.startUtc) : originalStart;
      const endUtc = patch.endUtc
        ? new Date(patch.endUtc)
        : row.isAllDay
          ? addDaysInZone(startUtc, allDayLength, row.timeZone)
          : new Date(startUtc.getTime() + durationMs);
      if (!touches(startUtc, endUtc)) return;
      result.push({ row, occurrenceStartUtc: originalStart, startUtc, endUtc, patch, isException: Boolean(exception) });
    };

    const seen = new Set<number>();
    for (const occurrence of expandSeries(series, rangeStart, rangeEnd)) {
      seen.add(occurrence.startUtc.getTime());
      push(occurrence.startUtc, occurrence.durationMs);
    }
    // Occurrences moved into this range from outside it.
    for (const [time, exception] of rowExceptions) {
      if (seen.has(time) || exception.kind === "cancelled") continue;
      // A leftover edit of a date the series no longer has is not an event.
      if (!isOccurrence(series, exception.occurrenceStartUtc)) continue;
      push(exception.occurrenceStartUtc, row.endUtc.getTime() - row.startUtc.getTime());
    }
  }
  return result.sort((a, b) => a.startUtc.getTime() - b.startUtc.getTime());
}

/** Prisma filter for rows that can have an occurrence inside the range. */
export function rangeWhere(rangeStart: Date, rangeEnd: Date) {
  return [
    { recurrenceFreq: null, startUtc: { lt: rangeEnd }, endUtc: { gte: rangeStart } },
    { recurrenceFreq: { not: null }, startUtc: { lt: rangeEnd } },
    // A later series whose occurrence was moved to an earlier date.
    { recurrenceFreq: { not: null }, exceptions: { some: { kind: "modified" } } },
  ];
}

/** The time an occurrence blocks. All-day events block whole days in `dayZone`. */
export function busySpan(
  occurrence: { row: { isAllDay: boolean; timeZone: string }; startUtc: Date; endUtc: Date },
  dayZone: string,
): { startUtc: Date; endUtc: Date } {
  if (!occurrence.row.isAllDay) return { startUtc: occurrence.startUtc, endUtc: occurrence.endUtc };
  const { startKey, endKey } = allDayRange(occurrence.startUtc, occurrence.endUtc, occurrence.row.timeZone);
  return { startUtc: dayKeyMinuteToUtc(startKey, 0, dayZone), endUtc: dayKeyMinuteToUtc(endKey, 0, dayZone) };
}
