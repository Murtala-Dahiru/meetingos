/**
 * Recurrence expansion — one series row expands into occurrence instants at
 * read time, so "edit this occurrence" patches one EventException instead of
 * duplicating unrelated rows.
 *
 * Wall-clock stability: every occurrence keeps the series' local time-of-day
 * in the event's IANA zone; each occurrence's start is re-derived through the
 * tz engine, so a 9:00 America/New_York weekly series stays 9:00 local across
 * DST transitions (its UTC instant shifts by the offset change). Event
 * duration stays fixed in absolute time, matching provider semantics.
 *
 * Date stepping happens in pure calendar-date space (a calendar date has the
 * same weekday in every zone); only the time-of-day resolves through the
 * event's IANA zone.
 */

import { localParts, zonedTimeToUtc } from "@/lib/calendar/tz";

export interface RecurrenceSpec {
  freq: "daily" | "weekly" | "monthly";
  interval: number;
  /** weekday codes for weekly series, e.g. ["MO", "WE", "FR"] */
  byDay?: string[];
  /** total occurrence count from the series start (1-based) */
  count?: number;
  /** inclusive local end date "YYYY-MM-DD" in the event's zone */
  until?: string;
}

export interface OccurrencePatch {
  title?: string;
  startUtc?: string;
  endUtc?: string;
  location?: string;
  description?: string;
  videoUrl?: string | null;
}

export interface SeriesOccurrence {
  /** UTC instant this occurrence starts at (before exception patching). */
  startUtc: Date;
  /** Fixed series duration in ms. */
  durationMs: number;
}

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

/** Normalizes a calendar date with possible overflow (month 13, day 32…). */
function normalizeDate(year: number, month: number, day: number) {
  const dt = new Date(Date.UTC(year, month - 1, day));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
    weekday: dt.getUTCDay(),
    key: "",
  };
}

function dateKey(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/** Monday of the given calendar date (RRULE WKST=MO, the common default). */
function mondayOf(year: number, month: number, day: number): number {
  const dt = new Date(Date.UTC(year, month - 1, day));
  const weekday = dt.getUTCDay();
  const delta = weekday === 0 ? -6 : 1 - weekday;
  return Date.UTC(year, month - 1, day) + delta * 86_400_000;
}

/**
 * Expands a series' occurrences that overlap [rangeStartUtc, rangeEndUtc].
 * `count` and `until` always count from the series start, so asking for a
 * far-future range of a bounded series correctly returns nothing.
 */
export function expandSeries(
  series: {
    startUtc: Date;
    endUtc: Date;
    timeZone: string;
    recurrence: RecurrenceSpec;
  },
  rangeStartUtc: Date,
  rangeEndUtc: Date,
): SeriesOccurrence[] {
  const { recurrence } = series;
  const interval = Math.max(1, Math.floor(recurrence.interval) || 1);
  const durationMs = series.endUtc.getTime() - series.startUtc.getTime();
  const start = localParts(series.startUtc, series.timeZone);
  const startWeekday = new Date(Date.UTC(start.year, start.month - 1, start.day)).getUTCDay();
  const byDay = recurrence.byDay?.length ? new Set(recurrence.byDay) : null;
  const anchorMonday = mondayOf(start.year, start.month, start.day);

  const occurrences: SeriesOccurrence[] = [];
  const MAX_ITERATIONS = 25_000; // hard stop: ~68 years of daily events
  let emitted = 0; // matched occurrences from series start (count budget)
  let cursor = { year: start.year, month: start.month, day: start.day };

  for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
    if (recurrence.count !== undefined && emitted >= recurrence.count) break;

    const validDate =
      recurrence.freq !== "monthly" || cursor.day <= daysInMonth(cursor.year, cursor.month);
    if (validDate) {
      if (recurrence.until && dateKey(cursor.year, cursor.month, cursor.day) > recurrence.until) {
        break;
      }

      let matchesNow = false;
      if (recurrence.freq === "daily") {
        matchesNow = true; // the cursor only ever steps whole intervals
      } else if (recurrence.freq === "weekly") {
        const weekDelta = (mondayOf(cursor.year, cursor.month, cursor.day) - anchorMonday) / 86_400_000 / 7;
        matchesNow = weekDelta % interval === 0;
        if (matchesNow) {
          const weekday = new Date(Date.UTC(cursor.year, cursor.month - 1, cursor.day)).getUTCDay();
          matchesNow = byDay ? byDay.has(WEEKDAY_CODES[weekday] ?? "MO") : weekday === startWeekday;
        }
      } else {
        const monthDelta = (cursor.year - start.year) * 12 + (cursor.month - start.month);
        matchesNow = monthDelta % interval === 0; // day always equals the anchor day
      }

      if (matchesNow) {
        emitted += 1;
        const occurrenceStart = zonedTimeToUtc(
          { year: cursor.year, month: cursor.month, day: cursor.day, hour: start.hour, minute: start.minute },
          series.timeZone,
        );
        const occurrenceEndMs = occurrenceStart.getTime() + durationMs;
        const overlapsRange =
          occurrenceStart.getTime() <= rangeEndUtc.getTime() &&
          occurrenceEndMs >= rangeStartUtc.getTime();
        if (overlapsRange) {
          occurrences.push({ startUtc: occurrenceStart, durationMs });
        }
        if (occurrenceStart.getTime() > rangeEndUtc.getTime()) break;
      }
    }

    // Advance the cursor in calendar-date space.
    if (recurrence.freq === "daily") {
      const next = normalizeDate(cursor.year, cursor.month, cursor.day + interval);
      cursor = { year: next.year, month: next.month, day: next.day };
    } else if (recurrence.freq === "weekly") {
      const next = normalizeDate(cursor.year, cursor.month, cursor.day + 1);
      cursor = { year: next.year, month: next.month, day: next.day };
    } else {
      const next = normalizeDate(cursor.year, cursor.month + interval, cursor.day);
      cursor = { year: next.year, month: next.month, day: cursor.day };
    }
  }

  return occurrences;
}

/** Decodes the "MO,WE,FR" storage format. */
export function decodeByDay(value: string | null | undefined): string[] | undefined {
  if (!value) return undefined;
  const codes = value
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter((code) => (WEEKDAY_CODES as readonly string[]).includes(code));
  return codes.length ? codes : undefined;
}

/** Parses and validates the recurrence columns into a spec (or null). */
export function decodeRecurrence(row: {
  recurrenceFreq: string | null;
  recurrenceInterval: number;
  recurrenceByDay: string | null;
  recurrenceCount: number | null;
  recurrenceUntil: string | null;
}): RecurrenceSpec | null {
  if (!row.recurrenceFreq) return null;
  if (row.recurrenceFreq !== "daily" && row.recurrenceFreq !== "weekly" && row.recurrenceFreq !== "monthly") {
    return null;
  }
  return {
    freq: row.recurrenceFreq,
    interval: row.recurrenceInterval || 1,
    byDay: decodeByDay(row.recurrenceByDay),
    count: row.recurrenceCount ?? undefined,
    until: row.recurrenceUntil ?? undefined,
  };
}

/** Next `limit` occurrences strictly after `afterUtc` (for agenda/suggest). */
export function nextOccurrences(
  series: {
    startUtc: Date;
    endUtc: Date;
    timeZone: string;
    recurrence: RecurrenceSpec;
  },
  afterUtc: Date,
  limit: number,
): SeriesOccurrence[] {
  const horizonMs = afterUtc.getTime() + 400 * 86_400_000; // ~13 months
  return expandSeries(series, afterUtc, new Date(horizonMs)).slice(0, limit);
}

type Series = Parameters<typeof expandSeries>[0];

/** True when the series really has an occurrence starting at this instant. */
export function isOccurrence(series: Series, instant: Date): boolean {
  return expandSeries(series, instant, instant).some((item) => item.startUtc.getTime() === instant.getTime());
}

/** Number of occurrences that start before `instant`. */
export function occurrencesBefore(series: Series, instant: Date): number {
  return expandSeries(series, series.startUtc, instant).filter((item) => item.startUtc < instant).length;
}
