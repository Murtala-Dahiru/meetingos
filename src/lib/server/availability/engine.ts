/**
 * Availability engine: pure functions, no database access.
 *
 * `computeSlots` (what a guest sees) and `isSlotAvailable` (what the booking
 * transaction checks) share one evaluation, so a slot that is offered is
 * judged by exactly the rules that offered it.
 *
 * Order of rules
 *   1. Bookable windows: weekday rules plus "free" exceptions. Touching and
 *      overlapping windows join, and windows may cross midnight.
 *   2. Time off, holidays and blocks always win over a window.
 *   3. Busy events always win, with room for this meeting's own buffers.
 *   4. Notice, booking window, and limits per day and per week.
 *
 * Results carry a code and a neutral reason. Neither ever names the event in
 * the way: that information belongs to the calendar owner only.
 */

import {
  addDaysInZone,
  dayKeyInZone,
  dayKeyMinuteToUtc,
  minutesOfDayInZone,
  shiftDayKey,
  weekdayOfDayKey,
} from "@/lib/calendar/tz";

export interface AvailabilityRuleData {
  weekday: number; // 0 (Sunday) … 6 (Saturday)
  startMinute: number; // minutes from local midnight; end <= start crosses midnight
  endMinute: number;
}

export interface AvailabilityExceptionData {
  kind: "busy" | "free" | "holiday" | "time-off";
  startUtc: Date;
  endUtc: Date;
}

export interface BusyIntervalData {
  startUtc: Date;
  endUtc: Date;
  /** Free time this block itself asks for, such as a booking with its own buffers. */
  bufferBeforeMinutes?: number;
  bufferAfterMinutes?: number;
}

export interface AvailabilityProfileData {
  timeZone: string;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeHours: number;
  maximumAdvanceDays: number;
  dailyBookingLimit: number | null;
  slotStepMinutes?: number;
}

/** Limits of one meeting type, counted over its own bookings. */
export interface TypeLimitData {
  daily: number | null;
  /** Weeks start on Monday in the profile's zone. */
  weekly: number | null;
  bookingStarts: Date[];
}

export interface AvailabilitySlot {
  startUtc: Date;
  endUtc: Date;
  /** Date and minute in the profile's zone. */
  localDayKey: string;
  localStartMinute: number;
}

export type UnavailableCode = "duration" | "notice" | "window" | "hours" | "time-off" | "busy" | "limit";

const REASONS: Record<UnavailableCode, string> = {
  duration: "The length doesn't match this meeting type",
  notice: "This time is too soon to book",
  window: "This date can't be booked yet",
  hours: "This time is outside the available hours",
  "time-off": "This time isn't available",
  busy: "This time was just taken",
  limit: "This day is fully booked",
};

interface Span {
  start: number;
  end: number;
}

const MINUTE = 60_000;
const DEFAULT_STEP = 15;

export interface AvailabilityInput {
  profile: AvailabilityProfileData;
  rules: AvailabilityRuleData[];
  exceptions: AvailabilityExceptionData[];
  busy: BusyIntervalData[];
  /** Starts of confirmed bookings, for the daily limit. */
  existingBookingStarts?: Date[];
  typeLimits?: TypeLimitData;
  nowUtc: Date;
}

/** The Monday that begins the week of a date. */
const weekOf = (dayKey: string) => shiftDayKey(dayKey, -((weekdayOfDayKey(dayKey) + 6) % 7));

/** End of the booking window: midnight after its last day (today is day one). */
export function bookingWindowEnd(nowUtc: Date, profile: AvailabilityProfileData): Date {
  return addDaysInZone(nowUtc, Math.max(1, profile.maximumAdvanceDays), profile.timeZone);
}

function mergeSpans(spans: Span[]): Span[] {
  const merged: Span[] = [];
  for (const span of [...spans].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && span.start <= last.end) last.end = Math.max(last.end, span.end);
    else merged.push({ ...span });
  }
  return merged;
}

/** Windows that begin on `dayKey` or, for exceptions, anywhere. */
function rawWindows(input: AvailabilityInput, firstDay: string, dayCount: number): Span[] {
  const { timeZone } = input.profile;
  const spans: Span[] = [];
  for (let offset = 0; offset < dayCount; offset += 1) {
    const dayKey = shiftDayKey(firstDay, offset);
    const weekday = weekdayOfDayKey(dayKey);
    for (const rule of input.rules) {
      if (rule.weekday !== weekday) continue;
      const endMinute = rule.endMinute > rule.startMinute ? rule.endMinute : rule.endMinute + 1440;
      const start = dayKeyMinuteToUtc(dayKey, rule.startMinute, timeZone).getTime();
      const end = dayKeyMinuteToUtc(dayKey, endMinute, timeZone).getTime();
      if (end > start) spans.push({ start, end });
    }
  }
  for (const exception of input.exceptions) {
    if (exception.kind === "free") spans.push({ start: exception.startUtc.getTime(), end: exception.endUtc.getTime() });
  }
  return spans;
}

class Evaluator {
  readonly raw: Span[];
  private readonly open: Span[];
  private readonly timeOff: Span[];
  private readonly busy: Span[];
  private readonly perDay = new Map<string, number>();
  private readonly typePerDay = new Map<string, number>();
  private readonly typePerWeek = new Map<string, number>();
  private readonly notice: number;
  private readonly windowEnd: number;
  private readonly step: number;

  constructor(
    private readonly input: AvailabilityInput,
    firstDay: string,
    dayCount: number,
  ) {
    const { profile, nowUtc } = input;
    // One day back for a window that started before midnight, one ahead for a
    // slot that runs into the next day's window.
    this.raw = rawWindows(input, shiftDayKey(firstDay, -1), dayCount + 2);
    this.open = mergeSpans(this.raw);
    this.timeOff = mergeSpans(
      input.exceptions
        .filter((exception) => exception.kind !== "free")
        .map((exception) => ({ start: exception.startUtc.getTime(), end: exception.endUtc.getTime() })),
    );
    // Room for the new meeting's buffers: it needs `before` minutes free ahead
    // of it, so each busy block reaches that much further to the right, and
    // `after` minutes further to the left. Where the block asks for more room
    // than the new meeting, the longer of the two pauses counts.
    this.busy = mergeSpans(
      input.busy.map((interval) => ({
        start: interval.startUtc.getTime() - Math.max(profile.bufferAfterMinutes, interval.bufferBeforeMinutes ?? 0) * MINUTE,
        end: interval.endUtc.getTime() + Math.max(profile.bufferBeforeMinutes, interval.bufferAfterMinutes ?? 0) * MINUTE,
      })),
    );
    for (const start of input.existingBookingStarts ?? []) {
      const key = dayKeyInZone(start, profile.timeZone);
      this.perDay.set(key, (this.perDay.get(key) ?? 0) + 1);
    }
    for (const start of input.typeLimits?.bookingStarts ?? []) {
      const key = dayKeyInZone(start, profile.timeZone);
      this.typePerDay.set(key, (this.typePerDay.get(key) ?? 0) + 1);
      this.typePerWeek.set(weekOf(key), (this.typePerWeek.get(weekOf(key)) ?? 0) + 1);
    }
    this.notice = nowUtc.getTime() + profile.minimumNoticeHours * 60 * MINUTE;
    this.windowEnd = bookingWindowEnd(nowUtc, profile).getTime();
    this.step = Math.max(5, profile.slotStepMinutes ?? DEFAULT_STEP) * MINUTE;
  }

  private static hits(spans: Span[], start: number, end: number): boolean {
    let [low, high] = [0, spans.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (spans[middle]!.end <= start) low = middle + 1;
      else high = middle;
    }
    return low < spans.length && spans[low]!.start < end;
  }

  check(start: number, end: number): UnavailableCode | null {
    if (start < this.notice) return "notice";
    if (end > this.windowEnd) return "window";
    if (!this.open.some((span) => start >= span.start && end <= span.end)) return "hours";
    if (Evaluator.hits(this.timeOff, start, end)) return "time-off";
    if (Evaluator.hits(this.busy, start, end)) return "busy";
    const { dailyBookingLimit, timeZone } = this.input.profile;
    if (dailyBookingLimit !== null && (this.perDay.get(dayKeyInZone(new Date(start), timeZone)) ?? 0) >= dailyBookingLimit) {
      return "limit";
    }
    const own = this.input.typeLimits;
    if (own && (own.daily !== null || own.weekly !== null)) {
      const key = dayKeyInZone(new Date(start), timeZone);
      if (own.daily !== null && (this.typePerDay.get(key) ?? 0) >= own.daily) return "limit";
      if (own.weekly !== null && (this.typePerWeek.get(weekOf(key)) ?? 0) >= own.weekly) return "limit";
    }
    return null;
  }

  /** Start times come from the grid of a window, never from the request alone. */
  onGrid(start: number): boolean {
    return this.raw.some((span) => start >= span.start && start < span.end && (start - span.start) % this.step === 0);
  }

  *starts(): Generator<number> {
    const seen = new Set<number>();
    for (const span of this.raw) {
      for (let start = span.start; start < span.end; start += this.step) {
        if (seen.has(start)) continue;
        seen.add(start);
        yield start;
      }
    }
  }
}

/** Bookable slots for `days` days, counted from today or from `fromDay`. */
export function computeSlots(
  input: AvailabilityInput & { durationMinutes: number; days?: number; fromDay?: string; limit?: number },
): AvailabilitySlot[] {
  const { timeZone } = input.profile;
  const firstDay = input.fromDay ?? dayKeyInZone(input.nowUtc, timeZone);
  const days = input.days ?? input.profile.maximumAdvanceDays;
  const evaluator = new Evaluator(input, firstDay, days);
  const from = dayKeyMinuteToUtc(firstDay, 0, timeZone).getTime();
  // An evening window of the last day may run past midnight.
  const lastDay = shiftDayKey(firstDay, days);
  const until = dayKeyMinuteToUtc(lastDay, 0, timeZone).getTime();
  const belongsToRange = (start: number) =>
    start >= from &&
    (start < until ||
      evaluator.raw.some((span) => span.start < until && span.start >= from && start >= span.start && start < span.end));

  const slots: AvailabilitySlot[] = [];
  for (const start of evaluator.starts()) {
    const end = start + input.durationMinutes * MINUTE;
    if (!belongsToRange(start) || evaluator.check(start, end) !== null) continue;
    const startUtc = new Date(start);
    slots.push({
      startUtc,
      endUtc: new Date(end),
      localDayKey: dayKeyInZone(startUtc, timeZone),
      localStartMinute: minutesOfDayInZone(startUtc, timeZone),
    });
  }
  slots.sort((a, b) => a.startUtc.getTime() - b.startUtc.getTime());
  return input.limit === undefined ? slots : slots.slice(0, input.limit);
}

/** Judges one requested slot against current data. */
export function isSlotAvailable(
  slot: { startUtc: Date; endUtc: Date },
  input: AvailabilityInput & { durationMinutes?: number },
): { ok: true } | { ok: false; code: UnavailableCode; reason: string } {
  const refuse = (code: UnavailableCode) => ({ ok: false as const, code, reason: REASONS[code] });
  const [start, end] = [slot.startUtc.getTime(), slot.endUtc.getTime()];
  if (input.durationMinutes !== undefined && end - start !== input.durationMinutes * MINUTE) return refuse("duration");
  if (!(end > start)) return refuse("duration");
  const evaluator = new Evaluator(input, dayKeyInZone(slot.startUtc, input.profile.timeZone), 1);
  const code = evaluator.check(start, end);
  if (code) return refuse(code);
  return evaluator.onGrid(start) ? { ok: true } : refuse("hours");
}

/** Shared time of two intervals; null when they only touch. */
export function intervalOverlap(
  a: { startUtc: Date; endUtc: Date },
  b: { startUtc: Date; endUtc: Date },
): { startUtc: Date; endUtc: Date } | null {
  const start = Math.max(a.startUtc.getTime(), b.startUtc.getTime());
  const end = Math.min(a.endUtc.getTime(), b.endUtc.getTime());
  return start < end ? { startUtc: new Date(start), endUtc: new Date(end) } : null;
}
