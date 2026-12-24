/**
 * Time-zone engine tests — UTC, Africa/Lagos (fixed +1), Europe/London, and
 * America/New_York across the 2027 DST transitions (US: Mar 14 / Nov 7;
 * EU: Mar 28 / Oct 31). Locks the gap/overlap semantics before anything
 * builds on the engine.
 */
import { describe, expect, it } from "vitest";
import {
  addDaysInZone,
  dayKeyInZone,
  formatInZone,
  isTimeZone,
  listTimeZones,
  localParts,
  offsetLabel,
  parseDayKey,
  startOfDayInZone,
  timeZoneOffsetMinutes,
  zonedTimeToUtc,
} from "@/lib/calendar/tz";

const NY = "America/New_York";
const LONDON = "Europe/London";
const LAGOS = "Africa/Lagos";

describe("time zone offsets", () => {
  it("Africa/Lagos is a fixed UTC+1 with no DST", () => {
    const winter = new Date("2027-01-15T12:00:00Z");
    const summer = new Date("2027-07-15T12:00:00Z");
    expect(timeZoneOffsetMinutes(LAGOS, winter)).toBe(60);
    expect(timeZoneOffsetMinutes(LAGOS, summer)).toBe(60);
    expect(offsetLabel(LAGOS, summer)).toBe("GMT+1");
  });

  it("London switches between GMT and BST", () => {
    expect(timeZoneOffsetMinutes(LONDON, new Date("2027-01-15T12:00:00Z"))).toBe(0);
    expect(timeZoneOffsetMinutes(LONDON, new Date("2027-07-15T12:00:00Z"))).toBe(60);
  });

  it("New York offsets around the 2027 transitions", () => {
    expect(timeZoneOffsetMinutes(NY, new Date("2027-03-13T12:00:00Z"))).toBe(-300); // EST
    expect(timeZoneOffsetMinutes(NY, new Date("2027-03-14T12:00:00Z"))).toBe(-240); // EDT
    expect(timeZoneOffsetMinutes(NY, new Date("2027-11-06T12:00:00Z"))).toBe(-240);
    expect(timeZoneOffsetMinutes(NY, new Date("2027-11-07T12:00:00Z"))).toBe(-300);
  });
});

describe("zonedTimeToUtc", () => {
  it("converts simple local times to UTC instants", () => {
    const utc = zonedTimeToUtc({ year: 2027, month: 3, day: 14, hour: 9, minute: 0 }, LAGOS);
    expect(utc.toISOString()).toBe("2027-03-14T08:00:00.000Z");
  });

  it("spring-forward gap shifts forward past the missing hour", () => {
    // 02:30 does not exist on 2027-03-14 in New York → 03:30 EDT.
    const utc = zonedTimeToUtc({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, NY);
    const parts = localParts(utc, NY);
    expect(`${parts.hour}:${String(parts.minute).padStart(2, "0")}`).toBe("3:30");
    expect(timeZoneOffsetMinutes(NY, utc)).toBe(-240);
  });

  it("fall-back ambiguity resolves to the first occurrence", () => {
    // 01:30 happens twice on 2027-11-07 in New York; the first is 01:30 EDT.
    const utc = zonedTimeToUtc({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, NY);
    expect(utc.toISOString()).toBe("2027-11-07T05:30:00.000Z");
    const parts = localParts(utc, NY);
    expect(parts.hour).toBe(1);
    expect(parts.minute).toBe(30);
  });

  it("round-trips local parts through UTC for all reference zones", () => {
    const zones = ["UTC", LAGOS, LONDON, NY, "Asia/Kolkata", "Australia/Sydney"];
    const instants = [
      new Date("2027-01-15T09:30:00Z"),
      new Date("2027-03-14T06:15:00Z"),
      new Date("2027-06-20T18:45:00Z"),
      new Date("2027-11-07T01:30:00Z"),
    ];
    for (const zone of zones) {
      for (const instant of instants) {
        const parts = localParts(instant, zone);
        const back = zonedTimeToUtc(
          { year: parts.year, month: parts.month, day: parts.day, hour: parts.hour, minute: parts.minute },
          zone,
        );
        // Unambiguous local times round-trip exactly.
        const hourMinute = `${parts.hour}:${parts.minute}`;
        if (hourMinute === "1:30" && zone === NY) continue; // ambiguous case covered above
        expect(back.toISOString()).toBe(instant.toISOString());
      }
    }
  });
});

describe("day boundaries", () => {
  it("dayKeyInZone maps an instant to its local calendar date", () => {
    // 00:30 UTC is still the previous evening in New York.
    expect(dayKeyInZone(new Date("2027-03-14T00:30:00Z"), NY)).toBe("2027-03-13");
    expect(dayKeyInZone(new Date("2027-03-14T00:30:00Z"), LAGOS)).toBe("2027-03-14");
  });

  it("startOfDayInZone returns local midnight across DST", () => {
    // Mar 13 midnight is EST (05:00Z); Mar 14 midnight is EDT (04:00Z).
    expect(startOfDayInZone(new Date("2027-03-13T15:00:00Z"), NY).toISOString()).toBe(
      "2027-03-13T05:00:00.000Z",
    );
    // Mar 14 midnight is still EST (the jump is at 2am local) → 05:00Z.
    expect(startOfDayInZone(new Date("2027-03-14T15:00:00Z"), NY).toISOString()).toBe(
      "2027-03-14T05:00:00.000Z",
    );
  });

  it("addDaysInZone steps local calendar days", () => {
    const next = addDaysInZone(new Date("2027-03-13T15:00:00Z"), 1, NY);
    expect(next.toISOString()).toBe("2027-03-14T05:00:00.000Z");
  });
});

describe("helpers", () => {
  it("offsetLabel renders half-hour zones", () => {
    expect(offsetLabel("Asia/Kolkata", new Date("2027-06-01T00:00:00Z"))).toBe("GMT+5:30");
  });

  it("formatInZone formats in the given zone", () => {
    const text = formatInZone(new Date("2027-03-14T12:00:00Z"), NY, {
      hour: "numeric",
      minute: "2-digit",
    });
    expect(text).toBe("8:00 AM");
  });

  it("parseDayKey validates strictly", () => {
    expect(parseDayKey("2027-03-14")).toEqual({ year: 2027, month: 3, day: 14 });
    expect(parseDayKey("2027-13-01")).toBeNull();
    expect(parseDayKey("not-a-date")).toBeNull();
  });

  it("isTimeZone rejects invalid zone names", () => {
    expect(isTimeZone("America/New_York")).toBe(true);
    expect(isTimeZone("Mars/Olympus_Mons")).toBe(false);
  });

  it("listTimeZones includes the reference zones", () => {
    const zones = listTimeZones();
    expect(zones.length).toBeGreaterThan(100);
    expect(zones).toContain("Africa/Lagos");
    expect(zones).toContain("America/New_York");
    expect(zones.some((zone) => zone === "UTC" || zone === "Etc/UTC")).toBe(true);
  });

  it("the offset doesn't depend on the seconds of the instant", () => {
    for (const time of ["12:00:29.999", "12:00:30.000", "12:59:59.999"]) {
      const instant = new Date(`2027-06-01T${time}Z`);
      expect(offsetLabel("Africa/Lagos", instant)).toBe("GMT+1");
      expect(offsetLabel("Asia/Kolkata", instant)).toBe("GMT+5:30");
      expect(offsetLabel(NY, instant)).toBe("GMT-4");
      expect(addDaysInZone(instant, 0, NY).toISOString()).toBe("2027-06-01T04:00:00.000Z");
    }
  });
});
