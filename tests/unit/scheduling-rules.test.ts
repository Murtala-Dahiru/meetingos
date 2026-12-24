import { describe, expect, it } from "vitest";
import { parseRequest } from "@/lib/calendar/parse-request";
import { allDayRange, dayKeyMinuteToUtc } from "@/lib/calendar/tz";
import { computeSlots, isSlotAvailable, type AvailabilityInput } from "@/lib/server/availability/engine";
import { buildIcs, parseRrule, toRrule } from "@/lib/server/calendar/ics";
import { expandRows } from "@/lib/server/calendar/occurrences";
import { isOccurrence, occurrencesBefore } from "@/lib/server/calendar/recurrence";

// Tuesday, 22 December 2026, 10:00 in Lagos.
const NOW = new Date("2026-12-22T09:00:00Z");
const parse = (text: string, timeZone = "Africa/Lagos") => parseRequest(text, { now: NOW, timeZone });

describe("reading a scheduling request", () => {
  it("takes length, person, day and limit from one sentence", () => {
    const result = parse("45 min with Dana next Tuesday after 2pm");
    expect(result).toMatchObject({ durationMinutes: 45, names: ["Dana"], after: 14 * 60, time: null });
    expect(result.days).toMatchObject({ from: "2026-12-29", to: "2026-12-29" });
  });

  it.each([
    ["call tomorrow at 3pm", "2026-12-23", 15 * 60],
    ["review on March 5 at 9:30am", "2027-03-05", 9 * 60 + 30],
    ["review on 5 March 2027 at noon", "2027-03-05", 12 * 60],
    ["sync 2027-01-04 at 14:15", "2027-01-04", 14 * 60 + 15],
    ["lunch in 3 days at 12pm", "2026-12-25", 12 * 60],
  ])("%s", (text, day, minute) => {
    const result = parse(text);
    expect(result.days?.from).toBe(day);
    expect(result.time).toBe(minute);
    expect(result.assumptions).toEqual([]);
  });

  it.each([
    ["a 1 hour call", 60],
    ["half an hour with Sam", 30],
    ["1.5 hours of planning", 90],
    ["1h30 planning", 90],
    ["90-minute workshop", 90],
    ["two hours on Friday", 120],
    ["catch up on Friday", null],
  ])("length of “%s”", (text, minutes) => expect(parse(text).durationMinutes).toBe(minutes));

  it("says so when a bare hour could mean two things", () => {
    const result = parse("meet Friday at 3");
    expect(result.time).toBe(15 * 60);
    expect(result.assumptions.join()).toContain("3:00 PM");
  });

  it("reads several people, addresses and alternatives for the day", () => {
    const result = parse("Schedule 30 minutes with Priya Nair, Sam and lee@example.com on Tuesday or Thursday next week about pricing");
    expect(result.names).toEqual(["Priya Nair", "Sam"]);
    expect(result.emails).toEqual(["lee@example.com"]);
    expect(result.weekdays.sort()).toEqual([2, 4]);
    expect(result.days).toMatchObject({ from: "2026-12-28", to: "2027-01-03" });
    expect(result.title).toBe("Pricing");
  });

  it("doesn't take instructions from a quoted title", () => {
    const result = parse('Schedule "Friday demo with Acme" tomorrow for 30 minutes');
    expect(result.title).toBe("Friday demo with Acme");
    expect(result.days?.from).toBe("2026-12-23");
    expect(result.names).toEqual([]);
  });

  it("a range gives start and length; between gives limits", () => {
    expect(parse("focus from 2 to 4pm tomorrow")).toMatchObject({ time: 14 * 60, durationMinutes: 120 });
    expect(parse("30 min between 9am and 11am tomorrow")).toMatchObject({ after: 540, before: 660, durationMinutes: 30 });
  });

  it("leaves everything open when nothing is said", () => {
    expect(parse("meeting")).toMatchObject({ title: null, durationMinutes: null, days: null, time: null, names: [] });
  });
});

const profile = {
  timeZone: "America/New_York",
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minimumNoticeHours: 0,
  maximumAdvanceDays: 400,
  dailyBookingLimit: null,
  slotStepMinutes: 30,
};
const everyDay = (startMinute: number, endMinute: number) =>
  Array.from({ length: 7 }, (_, weekday) => ({ weekday, startMinute, endMinute }));
const input = (over: Partial<AvailabilityInput> & { timeZone?: string } = {}): AvailabilityInput => ({
  profile: { ...profile, timeZone: over.timeZone ?? profile.timeZone },
  rules: everyDay(9 * 60, 17 * 60),
  exceptions: [],
  busy: [],
  nowUtc: new Date("2027-01-01T00:00:00Z"),
  ...over,
});

describe("availability across time zones", () => {
  it.each([
    ["UTC", "2027-03-28", "2027-03-28T09:00:00.000Z"],
    ["Africa/Lagos", "2027-03-28", "2027-03-28T08:00:00.000Z"],
    ["Europe/London", "2027-03-27", "2027-03-27T09:00:00.000Z"],
    ["Europe/London", "2027-03-28", "2027-03-28T08:00:00.000Z"], // clocks went forward that night
    ["Europe/London", "2027-10-31", "2027-10-31T09:00:00.000Z"], // and back again
    ["America/New_York", "2027-03-13", "2027-03-13T14:00:00.000Z"],
    ["America/New_York", "2027-03-14", "2027-03-14T13:00:00.000Z"],
    ["America/New_York", "2027-11-07", "2027-11-07T14:00:00.000Z"],
  ])("%s opens at 9:00 local on %s", (timeZone, fromDay, expected) => {
    const slots = computeSlots({ ...input({ timeZone }), durationMinutes: 60, fromDay, days: 1 });
    expect(slots[0]!.startUtc.toISOString()).toBe(expected);
    expect(slots).toHaveLength(15);
  });

  it("offers no time inside the hour that doesn't exist", () => {
    const slots = computeSlots({ ...input({ rules: everyDay(60, 5 * 60) }), durationMinutes: 30, fromDay: "2027-03-14", days: 1 });
    const starts = slots.map((slot) => slot.startUtc.getTime());
    expect(new Set(starts).size).toBe(starts.length);
    expect(slots.some((slot) => slot.localStartMinute >= 120 && slot.localStartMinute < 180)).toBe(false);
  });

  it("every offered slot passes the check used when booking", () => {
    for (const timeZone of ["UTC", "Africa/Lagos", "Europe/London", "America/New_York"]) {
      const base = input({
        timeZone,
        rules: [...everyDay(9 * 60, 12 * 60), ...everyDay(22 * 60, 2 * 60)],
        busy: [{ startUtc: new Date("2027-03-14T15:10:00Z"), endUtc: new Date("2027-03-14T15:50:00Z") }],
      });
      base.profile = { ...base.profile, bufferBeforeMinutes: 10, bufferAfterMinutes: 20 };
      const slots = computeSlots({ ...base, durationMinutes: 45, fromDay: "2027-03-13", days: 3 });
      expect(slots.length).toBeGreaterThan(10);
      for (const slot of slots) expect(isSlotAvailable(slot, { ...base, durationMinutes: 45 })).toEqual({ ok: true });
    }
  });

  it("refuses wrong lengths, times off the grid and anything outside the rules", () => {
    const at = (time: string, minutes = 30) => ({
      startUtc: new Date(`2027-02-01T${time}:00Z`),
      endUtc: new Date(Date.parse(`2027-02-01T${time}:00Z`) + minutes * 60_000),
    });
    const base = { ...input({ timeZone: "UTC" }), durationMinutes: 30 };
    expect(isSlotAvailable(at("09:00"), base)).toEqual({ ok: true });
    expect(isSlotAvailable(at("09:00", 480), base)).toMatchObject({ ok: false, code: "duration" });
    expect(isSlotAvailable(at("09:07"), base)).toMatchObject({ ok: false, code: "hours" });
    expect(isSlotAvailable(at("16:45"), base)).toMatchObject({ ok: false, code: "hours" });
    expect(isSlotAvailable(at("08:30"), base)).toMatchObject({ ok: false, code: "hours" });
  });

  it("keeps the right side free for each buffer", () => {
    const base = { ...input({ timeZone: "UTC" }), durationMinutes: 30 };
    base.busy = [{ startUtc: new Date("2027-02-01T12:00:00Z"), endUtc: new Date("2027-02-01T13:00:00Z") }];
    const starts = (before: number, after: number) =>
      computeSlots({ ...base, profile: { ...base.profile, bufferBeforeMinutes: before, bufferAfterMinutes: after }, fromDay: "2027-02-01", days: 1 }).map(
        (slot) => slot.startUtc.toISOString().slice(11, 16),
      );
    expect(starts(30, 0)).toContain("11:30");
    expect(starts(30, 0)).not.toContain("13:00");
    expect(starts(0, 30)).not.toContain("11:30");
    expect(starts(0, 30)).toContain("13:00");
  });
});

describe("series", () => {
  const series = {
    startUtc: new Date("2027-03-08T14:00:00Z"), // Monday 9:00 New York, before the clocks change
    endUtc: new Date("2027-03-08T15:00:00Z"),
    timeZone: "America/New_York",
    recurrence: { freq: "weekly" as const, interval: 1, byDay: ["MO"], count: 4 },
  };

  it("keeps its local time when the clocks change", () => {
    expect(isOccurrence(series, new Date("2027-03-15T13:00:00Z"))).toBe(true);
    expect(isOccurrence(series, new Date("2027-03-15T14:00:00Z"))).toBe(false);
    expect(occurrencesBefore(series, new Date("2027-03-22T13:00:00Z"))).toBe(2);
    expect(isOccurrence(series, new Date("2027-04-05T13:00:00Z"))).toBe(false); // the fifth
  });

  const row = {
    id: "s",
    ...series,
    isAllDay: false,
    recurrenceFreq: "weekly",
    recurrenceInterval: 1,
    recurrenceByDay: "MO",
    recurrenceCount: 4,
    recurrenceUntil: null,
  };
  const exception = (patch: object, kind = "modified") => ({
    seriesEventId: "s",
    occurrenceStartUtc: new Date("2027-03-15T13:00:00Z"),
    kind,
    patchJson: JSON.stringify(patch),
  });

  it("shows an occurrence where it was moved to, and nowhere else", () => {
    const moved = exception({ startUtc: "2027-03-18T18:00:00.000Z", endUtc: "2027-03-18T19:00:00.000Z" });
    const on = (day: string) => expandRows([row], [moved], new Date(`${day}T00:00:00Z`), new Date(`${day}T23:59:00Z`));
    expect(on("2027-03-15")).toHaveLength(0);
    expect(on("2027-03-18")).toHaveLength(1);
  });

  it("drops cancelled occurrences and exceptions that match no occurrence", () => {
    const all = [new Date("2027-03-01T00:00:00Z"), new Date("2027-05-01T00:00:00Z")] as const;
    expect(expandRows([row], [exception({}, "cancelled")], ...all)).toHaveLength(3);
    const stray = { ...exception({ title: "Ghost" }), occurrenceStartUtc: new Date("2027-03-16T13:00:00Z") };
    expect(expandRows([row], [stray], ...all).map((item) => item.patch.title)).toEqual([undefined, undefined, undefined, undefined]);
  });

  it("an event that ends when the range starts is not in the range", () => {
    expect(expandRows([row], [], new Date("2027-03-08T15:00:00Z"), new Date("2027-03-08T16:00:00Z"))).toHaveLength(0);
  });
});

describe("calendar files and rules", () => {
  it("survive a round trip", () => {
    for (const spec of [
      { freq: "weekly" as const, interval: 2, byDay: ["MO", "WE"], count: 6 },
      { freq: "monthly" as const, interval: 1, until: "2027-09-30" },
      { freq: "daily" as const, interval: 3 },
    ]) {
      const rule = toRrule(spec, { startUtc: new Date("2027-03-08T14:00:00Z"), timeZone: "Europe/London", isAllDay: false });
      expect(parseRrule(rule, "Europe/London")).toMatchObject(spec);
    }
  });

  it("text can't add lines to the file", () => {
    const ics = buildIcs({
      uid: "x",
      sequence: 0,
      title: "Lunch\r\nATTENDEE:mailto:evil@example.com",
      description: "a;b,c\\d",
      location: "",
      url: null,
      startUtc: new Date("2027-03-08T14:00:00Z"),
      endUtc: new Date("2027-03-08T15:00:00Z"),
      isAllDay: false,
      timeZone: "UTC",
      attendees: [],
      status: "CONFIRMED",
      recurrence: null,
      exceptions: [],
    });
    expect(ics.split("\r\n").some((line) => line.startsWith("ATTENDEE"))).toBe(false);
    expect(ics.split("\r\n").every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  });

  it("an all-day range covers whole local days, clock change included", () => {
    const start = dayKeyMinuteToUtc("2027-03-14", 0, "America/New_York");
    const end = dayKeyMinuteToUtc("2027-03-15", 0, "America/New_York");
    expect(end.getTime() - start.getTime()).toBe(23 * 3_600_000);
    expect(allDayRange(start, end, "America/New_York")).toEqual({ startKey: "2027-03-14", endKey: "2027-03-15" });
  });
});
