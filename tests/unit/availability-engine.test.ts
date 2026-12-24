/**
 * Availability engine tests — working hours, buffers, notice, advance
 * window, daily limits, overnight windows, exceptions, and DST-day slots.
 */
import { describe, expect, it } from "vitest";
import { computeSlots, intervalOverlap, isSlotAvailable } from "@/lib/server/availability/engine";
import type { AvailabilityRuleData } from "@/lib/server/availability/engine";

const NY = "America/New_York";
const LONDON = "Europe/London";

const WEEKDAYS_9_TO_17: AvailabilityRuleData[] = [1, 2, 3, 4, 5].map((weekday) => ({
  weekday,
  startMinute: 9 * 60,
  endMinute: 17 * 60,
}));

const baseProfile = {
  timeZone: NY,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minimumNoticeHours: 0,
  maximumAdvanceDays: 14,
  dailyBookingLimit: null,
};

/** Monday 2027-03-08 09:00 EST — a stable mid-winter anchor. */
const NOW = new Date("2027-03-08T14:00:00.000Z");

function minutesOfDay(iso: string, timeZone = NY): number {
  const date = new Date(iso);
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", hourCycle: "h23" }).format(date));
  const minute = Number(new Intl.DateTimeFormat("en-US", { timeZone, minute: "2-digit" }).format(date));
  return hour * 60 + minute;
}

describe("computeSlots", () => {
  it("fills the working day with slots, respecting duration at the edges", () => {
    const slots = computeSlots({
      profile: baseProfile,
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [],
      durationMinutes: 30,
      nowUtc: NOW,
      days: 1,
    });
    expect(slots.length).toBeGreaterThan(0);
    expect(minutesOfDay(slots[0]!.startUtc.toISOString())).toBe(9 * 60);
    // Last 30-minute slot starts at 16:30 local.
    const last = slots[slots.length - 1]!;
    expect(minutesOfDay(last.startUtc.toISOString())).toBe(16 * 60 + 30);
    expect(minutesOfDay(last.endUtc.toISOString())).toBe(17 * 60);
  });

  it("skips days without rules (weekends)", () => {
    const slots = computeSlots({
      profile: baseProfile,
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [],
      durationMinutes: 30,
      nowUtc: NOW, // Monday
      days: 7,
    });
    const days = new Set(slots.map((slot) => slot.localDayKey));
    expect(days.size).toBe(5); // Mon–Fri only
  });

  it("blocks busy intervals and applies buffers around them", () => {
    // Busy 10:00–10:30 EST = 15:00–15:30Z on Mar 8.
    const slots = computeSlots({
      profile: { ...baseProfile, bufferBeforeMinutes: 10, bufferAfterMinutes: 10 },
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [
        {
          startUtc: new Date("2027-03-08T15:00:00Z"),
          endUtc: new Date("2027-03-08T15:30:00Z"),
        },
      ],
      durationMinutes: 30,
      nowUtc: NOW,
      days: 1,
    });
    const starts = slots.map((slot) => minutesOfDay(slot.startUtc.toISOString()));
    // Blocked region is 09:50–10:40 local: 09:30 slot would end 10:00 → blocked;
    // 09:00 slot is fine; 10:40 start is fine.
    expect(starts).not.toContain(9 * 60 + 30);
    expect(starts).toContain(9 * 60);
    expect(starts).toContain(10 * 60 + 45);
  });

  it("honors minimum notice", () => {
    const slots = computeSlots({
      profile: { ...baseProfile, minimumNoticeHours: 3 },
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [],
      durationMinutes: 30,
      nowUtc: new Date("2027-03-08T13:30:00.000Z"), // 08:30 EST
      days: 1,
    });
    // Earliest allowed start: 11:30 EST (14:30Z). The 09:00–11:15 starts drop.
    const first = slots[0]!;
    expect(minutesOfDay(first.startUtc.toISOString())).toBe(11 * 60 + 30);
  });

  it("enforces daily booking limits", () => {
    const slots = computeSlots({
      profile: { ...baseProfile, dailyBookingLimit: 2 },
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [],
      existingBookingStarts: [new Date("2027-03-08T15:00:00Z")],
      durationMinutes: 30,
      nowUtc: NOW,
      days: 1,
    });
    // One of two bookings is taken: the day stays open, with every free start.
    expect(slots.length).toBeGreaterThan(1);

    const full = computeSlots({
      profile: { ...baseProfile, dailyBookingLimit: 2 },
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [],
      existingBookingStarts: [new Date("2027-03-08T15:00:00Z"), new Date("2027-03-08T18:00:00Z")],
      durationMinutes: 30,
      nowUtc: NOW,
      days: 1,
    });
    expect(full).toHaveLength(0);
  });

  it("supports overnight windows crossing midnight", () => {
    const slots = computeSlots({
      profile: { ...baseProfile },
      rules: [{ weekday: 1, startMinute: 20 * 60, endMinute: 2 * 60 }], // 20:00–02:00
      exceptions: [],
      busy: [],
      durationMinutes: 60,
      nowUtc: NOW,
      days: 1,
    });
    expect(slots.length).toBeGreaterThan(0);
    const first = slots[0]!;
    expect(minutesOfDay(first.startUtc.toISOString())).toBe(20 * 60);
    const last = slots[slots.length - 1]!;
    // Last 60-minute slot starts 01:00 local (the next calendar day).
    expect(minutesOfDay(last.startUtc.toISOString())).toBe(1 * 60);
  });

  it("subtracts blocking exceptions and keeps free windows", () => {
    // All-day time off on Tuesday Mar 9.
    const blocked = computeSlots({
      profile: baseProfile,
      rules: WEEKDAYS_9_TO_17,
      exceptions: [
        { kind: "time-off", startUtc: new Date("2027-03-09T05:00:00Z"), endUtc: new Date("2027-03-10T04:00:00Z") },
      ],
      busy: [],
      durationMinutes: 30,
      nowUtc: NOW,
      days: 3,
    });
    expect(blocked.filter((slot) => slot.localDayKey === "2027-03-09")).toHaveLength(0);
    expect(blocked.filter((slot) => slot.localDayKey === "2027-03-10").length).toBeGreaterThan(0);
  });

  it("a free exception never unblocks a real busy event", () => {
    const slots = computeSlots({
      profile: baseProfile,
      rules: WEEKDAYS_9_TO_17,
      exceptions: [
        { kind: "free", startUtc: new Date("2027-03-08T05:00:00Z"), endUtc: new Date("2027-03-09T04:00:00Z") },
      ],
      busy: [
        { startUtc: new Date("2027-03-08T15:00:00Z"), endUtc: new Date("2027-03-08T15:30:00Z") },
      ],
      durationMinutes: 30,
      nowUtc: NOW,
      days: 1,
    });
    const starts = slots.map((slot) => slot.startUtc.toISOString());
    expect(starts).not.toContain("2027-03-08T15:00:00.000Z");
  });

  it("respects the maximum advance window", () => {
    const slots = computeSlots({
      profile: { ...baseProfile, maximumAdvanceDays: 2 },
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [],
      durationMinutes: 30,
      nowUtc: NOW,
      days: 14,
    });
    const dayKeys = new Set(slots.map((slot) => slot.localDayKey));
    expect(dayKeys.has("2027-03-08")).toBe(true);
    expect(dayKeys.has("2027-03-10")).toBe(false);
  });

  it("produces only real local times on a London DST-shift day", () => {
    // 2027-03-28: clocks jump 01:00→02:00 BST. A 00:00–04:00 window contains
    // no 01:xx local times, and lasts 3 absolute hours minus the skipped hour.
    const slots = computeSlots({
      profile: { ...baseProfile, timeZone: LONDON },
      rules: [{ weekday: 0, startMinute: 0, endMinute: 4 * 60 }], // Sunday window
      exceptions: [],
      busy: [],
      durationMinutes: 30,
      nowUtc: new Date("2027-03-28T00:00:00.000Z"), // already Sunday local
      days: 1,
    });
    expect(slots.length).toBeGreaterThan(0);
    for (const slot of slots) {
      const localHour = minutesOfDay(slot.startUtc.toISOString(), LONDON) / 60;
      expect(localHour).not.toBe(1); // the missing hour never appears
    }
    // First slot is local midnight (00:00 GMT = 00:00Z).
    expect(slots[0]!.startUtc.toISOString()).toBe("2027-03-28T00:00:00.000Z");
  });
});

describe("isSlotAvailable", () => {
  it("accepts a clean slot and rejects conflicts with reasons", () => {
    const shared = {
      profile: baseProfile,
      rules: WEEKDAYS_9_TO_17,
      exceptions: [],
      busy: [],
      nowUtc: NOW,
    };
    expect(isSlotAvailable({ startUtc: new Date("2027-03-08T14:00:00Z"), endUtc: new Date("2027-03-08T14:30:00Z") }, shared)).toEqual({ ok: true });

    const conflicted = isSlotAvailable(
      { startUtc: new Date("2027-03-08T15:00:00Z"), endUtc: new Date("2027-03-08T15:30:00Z") },
      {
        ...shared,
        busy: [{ startUtc: new Date("2027-03-08T15:00:00Z"), endUtc: new Date("2027-03-08T15:30:00Z") }],
      },
    );
    expect(conflicted).toMatchObject({ ok: false });
    if (!conflicted.ok) expect(conflicted.code).toBe("busy");

    const outside = isSlotAvailable(
      { startUtc: new Date("2027-03-08T12:00:00Z"), endUtc: new Date("2027-03-08T12:30:00Z") }, // 07:00 local
      shared,
    );
    expect(outside).toMatchObject({ ok: false });
  });

  it("rejects slots inside the minimum-notice window", () => {
    const result = isSlotAvailable(
      { startUtc: new Date("2027-03-08T14:00:00Z"), endUtc: new Date("2027-03-08T14:30:00Z") },
      {
        profile: { ...baseProfile, minimumNoticeHours: 24 },
        rules: WEEKDAYS_9_TO_17,
        exceptions: [],
        busy: [],
        nowUtc: NOW,
      },
    );
    expect(result).toMatchObject({ ok: false });
  });
});

describe("intervalOverlap", () => {
  it("returns the overlapping span of two meetings", () => {
    const overlap = intervalOverlap(
      { startUtc: new Date("2027-03-08T14:00:00Z"), endUtc: new Date("2027-03-08T15:00:00Z") },
      { startUtc: new Date("2027-03-08T14:30:00Z"), endUtc: new Date("2027-03-08T16:00:00Z") },
    );
    expect(overlap).toEqual({
      startUtc: new Date("2027-03-08T14:30:00Z"),
      endUtc: new Date("2027-03-08T15:00:00Z"),
    });
    expect(
      intervalOverlap(
        { startUtc: new Date("2027-03-08T14:00:00Z"), endUtc: new Date("2027-03-08T14:30:00Z") },
        { startUtc: new Date("2027-03-08T14:30:00Z"), endUtc: new Date("2027-03-08T15:00:00Z") },
      ),
    ).toBeNull(); // back-to-back is not a conflict
  });
});
