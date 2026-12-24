import type { CalendarEventView } from "./model";
import { allDayRange, dayKeyInZone, dayKeyMinuteToUtc, daysBetween, minutesOfDayInZone, shiftDayKey, weekdayOfDayKey } from "./tz";

/** Geometry of the calendar views. Pure: positions in, positions out. */

export const DAY_MINUTES = 1440;
const DAY_MS = 86_400_000;

export const eventKey = (event: Pick<CalendarEventView, "id" | "occurrenceStartUtc">) => `${event.id}|${event.occurrenceStartUtc}`;

export function weekStart(dayKey: string, startsOn: 0 | 1): string {
  return shiftDayKey(dayKey, -((weekdayOfDayKey(dayKey) - startsOn + 7) % 7));
}

export const dayRange = (from: string, count: number) => Array.from({ length: count }, (_, offset) => shiftDayKey(from, offset));

/** Full weeks that cover the month of `dayKey`. */
export function monthDays(dayKey: string, startsOn: 0 | 1): string[] {
  const first = `${dayKey.slice(0, 7)}-01`;
  const next = addMonths(first, 1);
  const from = weekStart(first, startsOn);
  return dayRange(from, Math.ceil(daysBetween(from, next) / 7) * 7);
}

/** Same day of another month, or that month's last day. */
export function addMonths(dayKey: string, months: number): string {
  const [year, month, day] = dayKey.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(year, month - 1 + months + 1, 0));
  return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(day, last.getUTCDate()))).toISOString().slice(0, 10);
}

/** All-day events, and timed ones too long for a day column, are bars. */
export function isBar(event: Pick<CalendarEventView, "isAllDay" | "startUtc" | "endUtc">): boolean {
  return event.isAllDay || Date.parse(event.endUtc) - Date.parse(event.startUtc) >= DAY_MS;
}

/** First day and the day after the last one. */
export function eventDays(event: Pick<CalendarEventView, "isAllDay" | "startUtc" | "endUtc" | "timeZone">, zone: string) {
  const [start, end] = [new Date(event.startUtc), new Date(event.endUtc)];
  // An all-day event is a date, wherever it is looked at from.
  if (event.isAllDay) return allDayRange(start, end, event.timeZone);
  const startKey = dayKeyInZone(start, zone);
  const lastKey = dayKeyInZone(new Date(Math.max(end.getTime() - 1, start.getTime())), zone);
  return { startKey, endKey: shiftDayKey(lastKey, 1) };
}

export interface TimedSegment<T> {
  item: T;
  /** Minutes on the wall clock of the day. */
  start: number;
  end: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
  /** Fractions of the column width. */
  left: number;
  width: number;
  /**
   * Extra width it may take underneath its neighbors. Only where they start
   * late enough that its title stays readable.
   */
  bleed: number;
}

/** The part of an interval that falls on a day, in wall-clock minutes. */
export function sliceDay(startUtc: Date, endUtc: Date, dayKey: string, zone: string) {
  const dayStart = dayKeyMinuteToUtc(dayKey, 0, zone);
  const dayEnd = dayKeyMinuteToUtc(shiftDayKey(dayKey, 1), 0, zone);
  if (startUtc >= dayEnd || endUtc <= dayStart) return null;
  const start = startUtc <= dayStart ? 0 : minutesOfDayInZone(startUtc, zone);
  let end = endUtc >= dayEnd ? DAY_MINUTES : minutesOfDayInZone(endUtc, zone);
  // The repeated hour in autumn can put the end before the start.
  if (end <= start) end = Math.min(DAY_MINUTES, start + Math.max(15, Math.round((endUtc.getTime() - startUtc.getTime()) / 60_000)));
  return { start, end, continuesBefore: startUtc < dayStart, continuesAfter: endUtc > dayEnd };
}

/**
 * Places the timed events of one day side by side where they overlap. Each
 * takes the free width to its right, so a single clash doesn't narrow others.
 */
export function layoutDay<T extends Pick<CalendarEventView, "startUtc" | "endUtc">>(
  items: T[],
  dayKey: string,
  zone: string,
  minMinutes = 20,
): TimedSegment<T>[] {
  const segments = items
    .flatMap((item) => {
      const slice = sliceDay(new Date(item.startUtc), new Date(item.endUtc), dayKey, zone);
      return slice ? [{ item, ...slice, left: 0, width: 1, bleed: 0 }] : [];
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  const visualEnd = (segment: { start: number; end: number }) => Math.max(segment.end, segment.start + minMinutes);
  const placed: TimedSegment<T>[] = [];
  let cluster: { segment: TimedSegment<T>; column: number }[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const columns = Math.max(0, ...cluster.map((entry) => entry.column)) + 1;
    for (const { segment, column } of cluster) {
      let span = 1;
      while (
        column + span < columns &&
        !cluster.some(
          (other) =>
            other.column === column + span && other.segment.start < visualEnd(segment) && visualEnd(other.segment) > segment.start,
        )
      ) {
        span += 1;
      }
      const covered = cluster.some(
        (other) =>
          other.column > column && other.segment.start < Math.min(visualEnd(segment), segment.start + 30) && visualEnd(other.segment) > segment.start,
      );
      const [left, width] = [column / columns, span / columns];
      placed.push({ ...segment, left, width, bleed: covered ? 0 : Math.min(1 - left - width, width * 0.7) });
    }
    cluster = [];
  };
  for (const segment of segments) {
    if (segment.start >= clusterEnd) flush();
    const taken = new Set(cluster.filter((entry) => visualEnd(entry.segment) > segment.start).map((entry) => entry.column));
    let column = 0;
    while (taken.has(column)) column += 1;
    cluster.push({ segment, column });
    clusterEnd = Math.max(cluster.length === 1 ? -1 : clusterEnd, visualEnd(segment));
  }
  flush();
  return placed;
}

export interface BarSegment<T> {
  item: T;
  /** Column of the first day and number of days shown. */
  column: number;
  span: number;
  lane: number;
  continuesBefore: boolean;
  continuesAfter: boolean;
}

/** Stacks bars over consecutive days; longer ones first keep their lane. */
export function layoutBars<T extends Pick<CalendarEventView, "isAllDay" | "startUtc" | "endUtc" | "timeZone">>(
  items: T[],
  days: string[],
  zone: string,
): BarSegment<T>[] {
  const first = days[0]!;
  const lanes: number[] = [];
  return items
    .flatMap((item) => {
      const { startKey, endKey } = eventDays(item, zone);
      const from = daysBetween(first, startKey);
      const to = daysBetween(first, endKey);
      if (to <= 0 || from >= days.length) return [];
      const column = Math.max(0, from);
      return [{ item, column, span: Math.min(days.length, to) - column, continuesBefore: from < 0, continuesAfter: to > days.length }];
    })
    .sort((a, b) => a.column - b.column || b.span - a.span)
    .map((bar) => {
      let lane = lanes.findIndex((end) => end <= bar.column);
      if (lane === -1) lane = lanes.length;
      lanes[lane] = bar.column + bar.span;
      return { ...bar, lane };
    });
}

/** Wall-clock blocks of weekly hours for the days shown, whatever the zone. */
export function hoursOnDay(
  rules: { weekday: number; startMinute: number; endMinute: number }[],
  rulesZone: string,
  dayKey: string,
  zone: string,
): { start: number; end: number }[] {
  const blocks: { start: number; end: number }[] = [];
  for (const offset of [-1, 0, 1]) {
    const key = shiftDayKey(dayKey, offset);
    for (const rule of rules) {
      if (rule.weekday !== weekdayOfDayKey(key)) continue;
      const end = rule.endMinute > rule.startMinute ? rule.endMinute : rule.endMinute + DAY_MINUTES;
      const slice = sliceDay(dayKeyMinuteToUtc(key, rule.startMinute, rulesZone), dayKeyMinuteToUtc(key, end, rulesZone), dayKey, zone);
      if (slice) blocks.push({ start: slice.start, end: slice.end });
    }
  }
  return blocks.sort((a, b) => a.start - b.start);
}
