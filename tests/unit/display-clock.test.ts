import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { timePresets } from "@/components/inbox/shared";
import { daysAway, displayDay, displayZone, fromLocalInput, minuteOfDay, setDisplayClock, showTime, toLocalInput } from "@/lib/display-clock";

/** Every screen shows the account's time zone, whatever the device says. */
describe("the clock every screen shares", () => {
  beforeEach(() => vi.stubGlobal("window", {}));
  afterEach(() => {
    setDisplayClock(null, null);
    vi.unstubAllGlobals();
  });
  const at = "2026-12-24T21:00:00Z";

  it("names one time for one meeting, by the account's zone and clock", () => {
    setDisplayClock("Pacific/Honolulu", "24h");
    expect(showTime(at, { hour: "2-digit", minute: "2-digit" })).toBe("11:00");
    setDisplayClock("Asia/Tokyo", "24h");
    expect(showTime(at, { hour: "2-digit", minute: "2-digit" })).toBe("06:00");
    expect(displayDay(at)).toBe("2026-12-25");
  });

  it("keeps another person's zone when it is asked for", () => {
    setDisplayClock("Asia/Tokyo", "24h");
    expect(showTime(at, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" })).toBe("21:00");
  });

  it("reads what is typed on the same clock it shows", () => {
    setDisplayClock("Pacific/Honolulu", "12h");
    expect(fromLocalInput("2026-12-24T11:00")!.toISOString()).toBe("2026-12-24T21:00:00.000Z");
    expect(toLocalInput(new Date(at))).toBe("2026-12-24T11:00");
    for (const wrong of ["", "2026-12-24", "2026-13-01T10:00", "2026-12-24T25:00"]) expect(fromLocalInput(wrong)).toBeNull();
  });

  it("counts calendar days across a clock change", () => {
    setDisplayClock("Europe/Berlin", "24h");
    const now = Date.parse("2026-10-24T20:00:00Z");
    expect(daysAway("2026-10-24T22:30:00Z", now)).toBe(1);
    expect(minuteOfDay(new Date(now), 1, 9 * 60).toISOString()).toBe("2026-10-25T08:00:00.000Z");
  });

  it("offers snooze times in the account's morning", () => {
    setDisplayClock("Pacific/Honolulu", "12h");
    const presets = Object.fromEntries(timePresets(new Date(at)).map(({ label, at: time }) => [label, time.toISOString()]));
    expect(presets).toEqual({ "Later today": "2026-12-25T03:00:00.000Z", "Tomorrow morning": "2026-12-25T19:00:00.000Z", "Next Monday": "2026-12-28T19:00:00.000Z" });
  });

  it("uses the device's clock for a guest", () => {
    setDisplayClock(null, null);
    expect(displayZone()).toBe(Intl.DateTimeFormat().resolvedOptions().timeZone);
  });
});
