import { describe, expect, it } from "vitest";
import { describeHours, rulesOverlap } from "@/lib/calendar/hours";

const rule = (weekday: number, startMinute: number, endMinute: number) => ({ weekday, startMinute, endMinute });

describe("weekly hours", () => {
  it("accepts touching windows and rejects shared time", () => {
    expect(rulesOverlap([rule(1, 540, 720), rule(1, 720, 1020)])).toBe(false);
    expect(rulesOverlap([rule(1, 540, 780), rule(1, 720, 1020)])).toBe(true);
  });

  it("sees windows that run past midnight, also over the end of the week", () => {
    expect(rulesOverlap([rule(1, 1320, 120), rule(2, 60, 300)])).toBe(true);
    expect(rulesOverlap([rule(1, 1320, 120), rule(2, 120, 300)])).toBe(false);
    expect(rulesOverlap([rule(6, 1320, 120), rule(0, 60, 300)])).toBe(true);
  });

  it("groups days with the same hours", () => {
    const week = [1, 2, 3, 4, 5].map((day) => rule(day, 540, 1020));
    expect(describeHours([...week, rule(0, 630, 720)])).toEqual(["Mon to Fri, 9 am to 5 pm", "Sun, 10:30 am to 12 pm"]);
    expect(describeHours([])).toEqual([]);
  });
});
