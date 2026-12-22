/**
 * Availability slot engine (Part 4) — pure functions, no database access.
 *
 * Inputs are plain data (rules, exceptions, busy intervals); the booking
 * service re-runs `isSlotAvailable` inside its transaction so a booking is
 * confirmed only against live state, never against a stale browser list.
 *
 * All wall-clock logic resolves through the IANA tz engine, so overnight
 * windows and DST-transition days behave correctly.
 */

import { localParts, zonedTimeToUtc, dayKeyInZone, addDaysInZone, startOfDayInZone } from "@/lib/calendar/tz";

export interface AvailabilityRuleData {
  weekday: number; // 0 (Sunday) … 6 (Saturday)
  startMinute: number; // minutes from local midnight; end < start crosses midnight
  endMinute: number;
}

export interface AvailabilityExceptionData {
  kind: "busy" | "free" | "holiday" | "time-off";
  startUtc: Date;
  endUtc: Date;
  title?: string;
}

export interface BusyIntervalData {
  startUtc: Date;
  endUtc: Date;
  title?: string;
  /** Busy events respect the organizer's "show as free" choice. */
  showAs?: "busy" | "free";
}

export interface AvailabilityProfileData {
  timeZone: string;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  minimumNoticeHours: number;
  maximumAdvanceDays: number;
  dailyBookingLimit: number | null;
}

export interface SlotCandidate {
  startUtc: Date;
  endUtc: Date;
  /** Local wall-clock keys for display in the organizer's zone. */
  localDayKey: string;
  localStartMinute: number;
}

export interface AvailabilitySlot extends SlotCandidate {
  reasons: string[];
}

interface Window {
  startUtc: Date;
  endUtc: Date;
  source: string;
}

const MINUTE = 60_000;
const DAY_MS = 86_400_000;

function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

/** Local instant for (dayKey + minute-of-day) in the profile's zone. */
function localInstant(dayKey: string, minuteOfDay: number, timeZone: string): Date {
  const [year, month, day] = dayKey.split("-").map(Number);
  const overflowDays = Math.floor(minuteOfDay / 1440);
  const withinDay = minuteOfDay % 1440;
  const base = Date.UTC(year!, month! - 1, day! + overflowDays);
  const normalized = new Date(base);
  return zonedTimeToUtc(
    {
      year: normalized.getUTCFullYear(),
      month: normalized.getUTCMonth() + 1,
      day: normalized.getUTCDate(),
      hour: Math.floor(withinDay / 60),
      minute: withinDay % 60,
    },
    timeZone,
  );
}

/** The next local calendar date after a day key. */
function nextDayKey(dayKey: string): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  const shifted = new Date(Date.UTC(year!, month! - 1, day! + 1));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, "0")}-${String(shifted.getUTCDate()).padStart(2, "0")}`;
}

/** A rule's end instant; end < start crosses midnight into the next day. */
function ruleWindow(rule: AvailabilityRuleData, dayKey: string, timeZone: string): Window {
  const startUtc = localInstant(dayKey, rule.startMinute, timeZone);
  const endUtc =
    rule.endMinute > rule.startMinute
      ? localInstant(dayKey, rule.endMinute, timeZone)
      : localInstant(nextDayKey(dayKey), rule.endMinute, timeZone);
  return { startUtc, endUtc, source: `rule-${rule.weekday}-${rule.startMinute}` };
}

/** End of the booking window: local end of the (now + advanceDays−1)-th day. */
function advanceWindowEnd(nowUtc: Date, maximumAdvanceDays: number, timeZone: string): Date {
  const days = Math.max(1, maximumAdvanceDays) - 1;
  return new Date(
    startOfDayInZone(new Date(nowUtc.getTime() + days * DAY_MS), timeZone).getTime() + DAY_MS,
  );
}

function subtractWindows(windows: Window[], cutStart: Date, cutEnd: Date): Window[] {
  const result: Window[] = [];
  for (const window of windows) {
    if (!overlaps(window.startUtc, window.endUtc, cutStart, cutEnd)) {
      result.push(window);
      continue;
    }
    if (cutStart.getTime() > window.startUtc.getTime()) {
      result.push({
        ...window,
        startUtc: window.startUtc,
        endUtc: new Date(Math.min(cutStart.getTime(), window.endUtc.getTime())),
      });
    }
    if (cutEnd.getTime() < window.endUtc.getTime()) {
      result.push({
        ...window,
        startUtc: new Date(Math.max(cutEnd.getTime(), window.startUtc.getTime())),
        endUtc: window.endUtc,
      });
    }
  }
  return result.filter((w) => w.endUtc.getTime() - w.startUtc.getTime() >= MINUTE);
}

/**
 * Computes bookable slots for the next `days` local days (defaults to the
 * profile's advance window). Busy intervals expand by the profile's buffers.
 */
export function computeSlots(input: {
  profile: AvailabilityProfileData;
  rules: AvailabilityRuleData[];
  exceptions: AvailabilityExceptionData[];
  busy: BusyIntervalData[];
  /** Existing booking starts, for daily limits (organizer-side). */
  existingBookingStarts?: Date[];
  durationMinutes: number;
  nowUtc: Date;
  days?: number;
  slotStepMinutes?: number;
  limit?: number;
}): AvailabilitySlot[] {
  const { profile, rules, exceptions, busy } = input;
  const timeZone = profile.timeZone;
  const stepMs = (input.slotStepMinutes ?? 15) * MINUTE;
  const durationMs = input.durationMinutes * MINUTE;
  const noticeCutoff = new Date(input.nowUtc.getTime() + profile.minimumNoticeHours * 3_600_000);
  const windowEnd = advanceWindowEnd(input.nowUtc, profile.maximumAdvanceDays, timeZone);
  const totalDays = input.days ?? profile.maximumAdvanceDays;

  const slots: AvailabilitySlot[] = [];
  const dayCounters = new Map<string, number>();
  for (const bookingStart of input.existingBookingStarts ?? []) {
    const key = dayKeyInZone(bookingStart, timeZone);
    dayCounters.set(key, (dayCounters.get(key) ?? 0) + 1);
  }

  for (let dayOffset = 0; dayOffset < totalDays && slots.length < (input.limit ?? 400); dayOffset += 1) {
    const dayStart = addDaysInZone(input.nowUtc, dayOffset, timeZone);
    const dayKey = dayKeyInZone(dayStart, timeZone);
    const weekday = localParts(dayStart, timeZone).weekday;

    if (profile.dailyBookingLimit !== null) {
      const used = dayCounters.get(dayKey) ?? 0;
      if (used >= profile.dailyBookingLimit) continue;
    }

    // 1. Working windows from the weekday rules (supports overnight spans).
    const windows: Window[] = rules
      .filter((rule) => rule.weekday === weekday)
      .map((rule) => ruleWindow(rule, dayKey, timeZone))
      .filter((w) => w.endUtc.getTime() - w.startUtc.getTime() >= durationMs);

    // "free" exceptions add bookable windows outside working hours.
    for (const exception of exceptions) {
      if (exception.kind === "free") {
        windows.push({ startUtc: exception.startUtc, endUtc: exception.endUtc, source: "exception-free" });
      }
    }
    if (windows.length === 0) continue;

    // 2. Blocked intervals: blocking exceptions + busy events, the latter
    //    expanded by the profile's buffers.
    const blocked: { startUtc: Date; endUtc: Date }[] = exceptions
      .filter((exception) => exception.kind !== "free")
      .map((exception) => ({ startUtc: exception.startUtc, endUtc: exception.endUtc }));
    for (const interval of busy) {
      if (interval.showAs === "free") continue;
      blocked.push({
        startUtc: new Date(interval.startUtc.getTime() - profile.bufferBeforeMinutes * MINUTE),
        endUtc: new Date(interval.endUtc.getTime() + profile.bufferAfterMinutes * MINUTE),
      });
    }

    // 3. Emit candidates on a grid anchored at each window's start; blocked
    //    intervals skip candidates instead of splitting windows, so the grid
    //    stays on clean :00/:15/:30/:45 marks.
    let remainingToday =
      profile.dailyBookingLimit === null
        ? Number.POSITIVE_INFINITY
        : profile.dailyBookingLimit - (dayCounters.get(dayKey) ?? 0);
    for (const window of windows) {
      for (
        let slotStart = window.startUtc.getTime();
        slotStart + durationMs <= window.endUtc.getTime();
        slotStart += stepMs
      ) {
        if (slots.length >= (input.limit ?? 400)) break;
        if (remainingToday <= 0) break;
        const startUtc = new Date(slotStart);
        const endUtc = new Date(slotStart + durationMs);
        if (startUtc < noticeCutoff) continue;
        if (endUtc > windowEnd) continue;
        const hitsBlocked = blocked.some(
          (interval) =>
            slotStart < interval.endUtc.getTime() && interval.startUtc.getTime() < slotStart + durationMs,
        );
        if (hitsBlocked) continue;

        const localStart = localParts(startUtc, timeZone);
        slots.push({
          startUtc,
          endUtc,
          localDayKey: dayKey,
          localStartMinute: localStart.hour * 60 + localStart.minute,
          reasons: [slotReason(localStart.hour, timeZone)],
        });
        remainingToday -= 1;
      }
    }
  }

  return slots;
}

function slotReason(localHour: number, timeZone: string): string {
  const partOfDay =
    localHour < 12 ? "morning" : localHour < 17 ? "afternoon" : "evening";
  return `Within working hours (${partOfDay}, ${timeZone})`;
}

/**
 * Revalidates a single slot against live data. The booking transaction calls
 * this with freshly-read state before confirming a reservation.
 */
export function isSlotAvailable(
  slot: { startUtc: Date; endUtc: Date },
  input: {
    profile: AvailabilityProfileData;
    rules: AvailabilityRuleData[];
    exceptions: AvailabilityExceptionData[];
    busy: BusyIntervalData[];
    existingBookingStarts?: Date[];
    durationMinutes?: number;
    nowUtc: Date;
  },
): { ok: true } | { ok: false; reason: string } {
  const { profile } = input;
  const durationMinutes =
    input.durationMinutes ?? Math.round((slot.endUtc.getTime() - slot.startUtc.getTime()) / MINUTE);

  // Notice and advance window.
  const noticeCutoff = new Date(input.nowUtc.getTime() + profile.minimumNoticeHours * 3_600_000);
  if (slot.startUtc < noticeCutoff) {
    return { ok: false, reason: `Requires ${profile.minimumNoticeHours}h minimum notice` };
  }
  const windowEnd = advanceWindowEnd(input.nowUtc, profile.maximumAdvanceDays, profile.timeZone);
  if (slot.endUtc > windowEnd) {
    return { ok: false, reason: `Outside the ${profile.maximumAdvanceDays}-day booking window` };
  }

  // The slot must sit inside working windows (minus exceptions, plus frees).
  const timeZone = profile.timeZone;
  const dayKey = dayKeyInZone(slot.startUtc, timeZone);
  const weekday = localParts(slot.startUtc, timeZone).weekday;
  let windows: Window[] = input.rules
    .filter((rule) => rule.weekday === weekday)
    .map((rule) => ruleWindow(rule, dayKey, timeZone));
  for (const exception of input.exceptions) {
    if (exception.kind === "free") {
      windows.push({ startUtc: exception.startUtc, endUtc: exception.endUtc, source: "free" });
    } else {
      windows = subtractWindows(windows, exception.startUtc, exception.endUtc);
    }
  }

  const inWindow = windows.some(
    (w) => slot.startUtc >= w.startUtc && slot.endUtc <= w.endUtc,
  );
  // A "free" exception only unblocks dates, never busy events.
  const freeOverride = input.exceptions.some(
    (e) => e.kind === "free" && overlaps(slot.startUtc, slot.endUtc, e.startUtc, e.endUtc),
  );
  if (!inWindow && !freeOverride) {
    return { ok: false, reason: "Outside working hours or during time off" };
  }

  // Buffers + busy events (free overrides never beat real busy events).
  for (const interval of input.busy) {
    if (interval.showAs === "free") continue;
    const blockedStart = new Date(interval.startUtc.getTime() - profile.bufferBeforeMinutes * MINUTE);
    const blockedEnd = new Date(interval.endUtc.getTime() + profile.bufferAfterMinutes * MINUTE);
    if (overlaps(slot.startUtc, slot.endUtc, blockedStart, blockedEnd)) {
      return {
        ok: false,
        reason: interval.title ? `Conflicts with ${interval.title} (incl. buffers)` : "Conflicts with an existing event",
      };
    }
  }

  // Daily limit.
  if (profile.dailyBookingLimit !== null) {
    const sameDay = (input.existingBookingStarts ?? []).filter(
      (start) => dayKeyInZone(start, timeZone) === dayKey,
    );
    if (sameDay.length >= profile.dailyBookingLimit) {
      return { ok: false, reason: `Daily booking limit reached (${profile.dailyBookingLimit})` };
    }
  }

  void durationMinutes;
  return { ok: true };
}

/** Overlap helper reused by conflict detection and the conflict assistant. */
export function intervalOverlap(
  a: { startUtc: Date; endUtc: Date },
  b: { startUtc: Date; endUtc: Date },
): { startUtc: Date; endUtc: Date } | null {
  if (!overlaps(a.startUtc, a.endUtc, b.startUtc, b.endUtc)) return null;
  return {
    startUtc: new Date(Math.max(a.startUtc.getTime(), b.startUtc.getTime())),
    endUtc: new Date(Math.min(a.endUtc.getTime(), b.endUtc.getTime())),
  };
}
