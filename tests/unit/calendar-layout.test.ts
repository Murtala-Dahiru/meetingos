import { describe, expect, it } from "vitest";
import { addMonths, hoursOnDay, layoutBars, layoutDay, monthDays, weekStart } from "@/lib/calendar/layout";

const timed = (name: string, start: string, end: string) => ({
  name,
  startUtc: `2027-03-10T${start}:00Z`,
  endUtc: `2027-03-10T${end}:00Z`,
  isAllDay: false,
  timeZone: "UTC",
});
const place = (items: ReturnType<typeof timed>[]) =>
  Object.fromEntries(layoutDay(items, "2027-03-10", "UTC").map((s) => [s.item.name, [Number(s.left.toFixed(2)), Number(s.width.toFixed(2))]]));

describe("side by side", () => {
  it("gives separate events the full width", () => {
    expect(place([timed("a", "09:00", "10:00"), timed("b", "10:00", "11:00")])).toEqual({ a: [0, 1], b: [0, 1] });
  });

  it("splits only where events overlap", () => {
    expect(place([timed("a", "09:00", "10:00"), timed("b", "09:30", "10:30"), timed("c", "13:00", "14:00")])).toEqual({
      a: [0, 0.5],
      b: [0.5, 0.5],
      c: [0, 1],
    });
  });

  it("reuses a freed column and widens into free space", () => {
    const result = place([timed("long", "09:00", "12:00"), timed("a", "09:00", "10:00"), timed("b", "09:30", "10:00"), timed("late", "11:00", "12:00")]);
    expect(result.long).toEqual([0, 0.33]);
    expect(result.late).toEqual([0.33, 0.67]);
  });

  it("reaches under a neighbor only when that starts later", () => {
    const [a] = layoutDay([timed("a", "09:00", "11:00"), timed("b", "09:30", "10:30")], "2027-03-10", "UTC");
    expect(a!.bleed).toBeCloseTo(0.35);
    const [c] = layoutDay([timed("c", "09:00", "11:00"), timed("d", "09:15", "10:30")], "2027-03-10", "UTC");
    expect(c!.bleed).toBe(0);
  });

  it("no two events cover each other on a heavily booked day", () => {
    const items = Array.from({ length: 40 }, (_, i) => {
      const start = 8 * 60 + ((i * 37) % 540);
      const text = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
      return timed(`e${i}`, text(start), text(start + 15 + ((i * 13) % 90)));
    });
    const segments = layoutDay(items, "2027-03-10", "UTC");
    expect(segments).toHaveLength(40);
    for (const a of segments)
      for (const b of segments) {
        if (a === b || a.start >= b.end || b.start >= a.end) continue;
        expect(a.left + a.width <= b.left + 1e-9 || b.left + b.width <= a.left + 1e-9).toBe(true);
      }
  });

  it("cuts an overnight event at midnight on both days", () => {
    const item = { ...timed("n", "22:00", "23:00"), endUtc: "2027-03-11T02:00:00Z" };
    expect(layoutDay([item], "2027-03-10", "UTC")[0]).toMatchObject({ start: 1320, end: 1440, continuesAfter: true, continuesBefore: false });
    expect(layoutDay([item], "2027-03-11", "UTC")[0]).toMatchObject({ start: 0, end: 120, continuesAfter: false, continuesBefore: true });
  });
});

describe("bars over days", () => {
  const days = monthDays("2027-03-10", 1).slice(7, 14); // 8 to 14 March
  it("clips to the week, stacks overlaps and shares free lanes", () => {
    const bar = (name: string, from: string, to: string) => ({
      name,
      isAllDay: true,
      timeZone: "Africa/Lagos",
      startUtc: new Date(Date.parse(`${from}T00:00:00Z`) - 3_600_000).toISOString(),
      endUtc: new Date(Date.parse(`${to}T00:00:00Z`) - 3_600_000).toISOString(),
    });
    const result = layoutBars([bar("trip", "2027-03-05", "2027-03-10"), bar("fair", "2027-03-09", "2027-03-16"), bar("day", "2027-03-10", "2027-03-11")], days, "America/New_York");
    expect(result.map(({ item, column, span, lane, continuesBefore, continuesAfter }) => [item.name, column, span, lane, continuesBefore, continuesAfter])).toEqual([
      ["trip", 0, 2, 0, true, false],
      ["fair", 1, 6, 1, false, true],
      ["day", 2, 1, 0, false, false],
    ]);
  });
});

describe("dates", () => {
  it("month grids are whole weeks", () => {
    expect(monthDays("2027-02-15", 1)).toHaveLength(28);
    expect(monthDays("2026-08-10", 0)).toHaveLength(42);
    expect(weekStart("2026-12-22", 1)).toBe("2026-12-21");
    expect(weekStart("2026-12-20", 0)).toBe("2026-12-20");
  });
  it("a month later never skips a month", () => {
    expect(addMonths("2027-01-31", 1)).toBe("2027-02-28");
    expect(addMonths("2027-03-31", -1)).toBe("2027-02-28");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  });
  it("hours set in one zone show at the right place in another", () => {
    const rules = [{ weekday: 3, startMinute: 540, endMinute: 1020 }];
    expect(hoursOnDay(rules, "Africa/Lagos", "2027-03-10", "America/New_York")).toEqual([{ start: 180, end: 660 }]);
    expect(hoursOnDay([{ weekday: 3, startMinute: 1320, endMinute: 120 }], "UTC", "2027-03-11", "UTC")).toEqual([{ start: 0, end: 120 }]);
  });
});
