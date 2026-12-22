/**
 * Recurrence engine tests — expansion, count/until bounds, weekday rules,
 * monthly short months, and wall-clock stability across DST boundaries.
 */
import { describe, expect, it } from "vitest";
import { decodeByDay, decodeRecurrence, expandSeries, nextOccurrences } from "@/lib/server/calendar/recurrence";
import { localParts } from "@/lib/calendar/tz";

const NY = "America/New_York";

function series(overrides: Partial<Parameters<typeof expandSeries>[0]> = {}) {
  return {
    startUtc: new Date("2027-01-04T14:00:00.000Z"), // Mon Jan 4 2027, 09:00 EST
    endUtc: new Date("2027-01-04T14:30:00.000Z"),
    timeZone: NY,
    recurrence: { freq: "weekly" as const, interval: 1 },
    ...overrides,
  };
}

const FULL_RANGE = [new Date("2026-01-01T00:00:00Z"), new Date("2028-01-01T00:00:00Z")] as const;

describe("expandSeries", () => {
  it("expands a daily series with count", () => {
    const occurrences = expandSeries(
      series({ recurrence: { freq: "daily", interval: 1, count: 5 } }),
      ...FULL_RANGE,
    );
    expect(occurrences).toHaveLength(5);
    expect(occurrences[0]!.startUtc.toISOString()).toBe("2027-01-04T14:00:00.000Z");
    expect(occurrences[4]!.startUtc.toISOString()).toBe("2027-01-08T14:00:00.000Z");
  });

  it("honors an interval of 2 days", () => {
    const occurrences = expandSeries(
      series({ recurrence: { freq: "daily", interval: 2 } }),
      new Date("2027-01-01T00:00:00Z"),
      new Date("2027-01-12T00:00:00Z"),
    );
    expect(occurrences.map((o) => o.startUtc.toISOString().slice(0, 10))).toEqual([
      "2027-01-04",
      "2027-01-06",
      "2027-01-08",
      "2027-01-10",
    ]);
  });

  it("keeps local wall time stable across a DST transition", () => {
    // Weekly Mondays 09:00 New York from Mar 1 (EST) through Mar 29 (EDT).
    const occurrences = expandSeries(
      series({
        startUtc: new Date("2027-03-01T14:00:00.000Z"), // 09:00 EST
        endUtc: new Date("2027-03-01T14:30:00.000Z"),
        recurrence: { freq: "weekly", interval: 1 },
      }),
      new Date("2027-03-01T00:00:00Z"),
      new Date("2027-03-30T00:00:00Z"),
    );
    expect(occurrences.map((o) => o.startUtc.toISOString())).toEqual([
      "2027-03-01T14:00:00.000Z", // 09:00 EST (UTC-5)
      "2027-03-08T14:00:00.000Z", // still EST — transition is later that day
      "2027-03-15T13:00:00.000Z", // 09:00 EDT (UTC-4) after spring forward
      "2027-03-22T13:00:00.000Z",
      "2027-03-29T13:00:00.000Z",
    ]);
    for (const occurrence of occurrences) {
      const parts = localParts(occurrence.startUtc, NY);
      expect(parts.hour).toBe(9);
      expect(parts.minute).toBe(0);
    }
  });

  it("expands weekly byDay to the listed weekdays only", () => {
    // Anchor is Monday Jan 4 2027; byDay MO/WE picks Mon and Wed.
    const occurrences = expandSeries(
      series({ recurrence: { freq: "weekly", interval: 1, byDay: ["MO", "WE"] } }),
      new Date("2027-01-01T00:00:00Z"),
      new Date("2027-01-20T00:00:00Z"),
    );
    expect(occurrences.map((o) => o.startUtc.toISOString().slice(0, 10))).toEqual([
      "2027-01-04",
      "2027-01-06",
      "2027-01-11",
      "2027-01-13",
      "2027-01-18",
    ]);
  });

  it("honors a biweekly interval anchored on the series week", () => {
    const occurrences = expandSeries(
      series({ recurrence: { freq: "weekly", interval: 2 } }),
      new Date("2027-01-01T00:00:00Z"),
      new Date("2027-02-10T00:00:00Z"),
    );
    expect(occurrences.map((o) => o.startUtc.toISOString().slice(0, 10))).toEqual([
      "2027-01-04",
      "2027-01-18",
      "2027-02-01",
    ]);
  });

  it("monthly on the 31st skips short months", () => {
    const occurrences = expandSeries(
      series({
        startUtc: new Date("2027-01-31T14:00:00.000Z"),
        endUtc: new Date("2027-01-31T15:00:00.000Z"),
        recurrence: { freq: "monthly", interval: 1 },
      }),
      new Date("2027-01-01T00:00:00Z"),
      new Date("2027-05-10T00:00:00Z"),
    );
    expect(occurrences.map((o) => o.startUtc.toISOString().slice(0, 10))).toEqual([
      "2027-01-31",
      "2027-03-31", // February and April have no 31st — skipped, not clamped
    ]);
  });

  it("respects an inclusive local until date", () => {
    const occurrences = expandSeries(
      series({ recurrence: { freq: "daily", interval: 1, until: "2027-01-06" } }),
      ...FULL_RANGE,
    );
    expect(occurrences.map((o) => o.startUtc.toISOString().slice(0, 10))).toEqual([
      "2027-01-04",
      "2027-01-05",
      "2027-01-06",
    ]);
  });

  it("returns nothing when the range sits after a bounded series", () => {
    const occurrences = expandSeries(
      series({ recurrence: { freq: "daily", interval: 1, count: 3 } }),
      new Date("2028-01-01T00:00:00Z"),
      new Date("2028-02-01T00:00:00Z"),
    );
    expect(occurrences).toHaveLength(0);
  });

  it("filters to occurrences overlapping the range", () => {
    const occurrences = expandSeries(
      series({ recurrence: { freq: "daily", interval: 1 } }),
      new Date("2027-01-07T00:00:00Z"),
      new Date("2027-01-09T23:59:00Z"),
    );
    expect(occurrences.map((o) => o.startUtc.toISOString().slice(0, 10))).toEqual([
      "2027-01-07",
      "2027-01-08",
      "2027-01-09",
    ]);
  });

  it("keeps duration fixed in absolute time", () => {
    const occurrences = expandSeries(
      series({
        startUtc: new Date("2027-03-01T14:00:00.000Z"),
        endUtc: new Date("2027-03-01T15:30:00.000Z"),
        recurrence: { freq: "weekly", interval: 1 },
      }),
      new Date("2027-03-01T00:00:00Z"),
      new Date("2027-03-20T00:00:00Z"),
    );
    for (const occurrence of occurrences) {
      expect(occurrence.durationMs).toBe(90 * 60_000);
    }
  });
});

describe("nextOccurrences", () => {
  it("returns the next occurrences strictly after a point", () => {
    const occurrences = nextOccurrences(
      series({ recurrence: { freq: "daily", interval: 1 } }),
      new Date("2027-01-04T20:00:00Z"),
      3,
    );
    expect(occurrences.map((o) => o.startUtc.toISOString().slice(0, 10))).toEqual([
      "2027-01-05",
      "2027-01-06",
      "2027-01-07",
    ]);
  });
});

describe("decoding", () => {
  it("decodes byDay strings and filters junk", () => {
    expect(decodeByDay("MO, we ,XX")).toEqual(["MO", "WE"]);
    expect(decodeByDay(null)).toBeUndefined();
  });

  it("decodeRecurrence validates frequency", () => {
    expect(decodeRecurrence({ recurrenceFreq: "weekly", recurrenceInterval: 2, recurrenceByDay: "MO", recurrenceCount: 5, recurrenceUntil: null })).toEqual({
      freq: "weekly",
      interval: 2,
      byDay: ["MO"],
      count: 5,
      until: undefined,
    });
    expect(
      decodeRecurrence({ recurrenceFreq: "yearly", recurrenceInterval: 1, recurrenceByDay: null, recurrenceCount: null, recurrenceUntil: null }),
    ).toBeNull();
    expect(decodeRecurrence({ recurrenceFreq: null, recurrenceInterval: 1, recurrenceByDay: null, recurrenceCount: null, recurrenceUntil: null })).toBeNull();
  });
});
