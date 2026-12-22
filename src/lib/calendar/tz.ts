/**
 * IANA time-zone engine — wall-clock ↔ UTC instant conversion built on
 * Intl.DateTimeFormat (the platform's own tz database), never on fixed
 * offsets. Handles DST transitions, invalid local times (spring-forward gap
 * → shifted forward, like mainstream calendars) and ambiguous local times
 * (fall-back overlap → first occurrence).
 *
 * Pure functions, no database or server dependencies — unit-tested against
 * UTC, Africa/Lagos, Europe/London, and America/New_York DST boundaries.
 */

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number;
  second: number;
  weekday: number; // 0 (Sunday) … 6 (Saturday)
}

const PARTS_FORMAT_OPTIONS: Intl.DateTimeFormatOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  weekday: "short",
  hourCycle: "h23",
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", { ...PARTS_FORMAT_OPTIONS, timeZone });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

/** True when the string is a supported IANA time zone. */
export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric" }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/** All supported IANA zone names, with UTC always offered first. */
export function listTimeZones(): string[] {
  const intl = Intl as typeof Intl & { supportedValuesOf?: (key: string) => string[] };
  const zones = intl.supportedValuesOf?.("timeZone");
  if (!zones) return ["UTC"];
  return zones.includes("UTC") ? zones : ["UTC", ...zones];
}

/** Wall-clock parts of a UTC instant, as seen in `timeZone`. */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const parts = formatterFor(timeZone).formatToParts(instant);
  const get = (type: "year" | "month" | "day" | "hour" | "minute" | "second") =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  const weekdayName = parts.find((part) => part.type === "weekday")?.value ?? "";
  const weekdayIndex = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].findIndex((prefix) =>
    weekdayName.startsWith(prefix),
  );
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour: get("hour"),
    minute: get("minute"),
    second: get("second"),
    weekday: weekdayIndex === -1 ? 0 : weekdayIndex,
  };
}

/** UTC offset (minutes east of UTC) of `timeZone` at the given instant. */
export function timeZoneOffsetMinutes(timeZone: string, instant: Date): number {
  const atMs = Math.floor(instant.getTime() / 60_000) * 60_000; // strip ms drift
  const parts = localParts(instant, timeZone);
  const asUtcMs = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtcMs - atMs) / 60_000);
}

/**
 * Converts a local wall-clock time in `timeZone` to the UTC instant.
 *
 * DST semantics:
 * - Ambiguous wall time (clocks fell back): returns the FIRST occurrence
 *   (still on the pre-transition offset).
 * - Invalid wall time (clocks sprang forward): shifts forward past the gap,
 *   matching mainstream calendar behavior.
 */
export function zonedTimeToUtc(
  parts: Pick<LocalParts, "year" | "month" | "day" | "hour" | "minute">,
  timeZone: string,
): Date {
  const wallMs =
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, 0, 0);

  const offset1 = timeZoneOffsetMinutes(timeZone, new Date(wallMs));
  const candidate1Ms = wallMs - offset1 * 60_000;
  const offset2 = timeZoneOffsetMinutes(timeZone, new Date(candidate1Ms));
  if (offset2 === offset1) return new Date(candidate1Ms);

  const candidate2Ms = wallMs - offset2 * 60_000;
  const offset3 = timeZoneOffsetMinutes(timeZone, new Date(candidate2Ms));
  if (offset3 === offset2) return new Date(candidate2Ms);

  // Edge case: the wall time is invalid (spring-forward gap) or ambiguous
  // (fall-back overlap). A candidate is valid when it reproduces the input
  // wall clock; ambiguous times take the first occurrence, gaps shift
  // forward past the transition (02:30 → 03:30), matching mainstream
  // calendar behavior.
  const reproducesWall = (ms: number): boolean => {
    const candidateParts = localParts(new Date(ms), timeZone);
    return (
      candidateParts.month === parts.month &&
      candidateParts.day === parts.day &&
      candidateParts.hour === parts.hour &&
      candidateParts.minute === parts.minute
    );
  };
  const valid1 = reproducesWall(candidate1Ms);
  const valid2 = reproducesWall(candidate2Ms);
  if (valid1 && valid2) return new Date(Math.min(candidate1Ms, candidate2Ms));
  if (valid1) return new Date(candidate1Ms);
  if (valid2) return new Date(candidate2Ms);
  return new Date(wallMs - Math.min(offset1, offset2) * 60_000);
}

/** UTC instant of local midnight in `timeZone` for the date of `instant`. */
export function startOfDayInZone(instant: Date, timeZone: string): Date {
  const parts = localParts(instant, timeZone);
  return zonedTimeToUtc({ ...parts, hour: 0, minute: 0 }, timeZone);
}

/** UTC instant of local midnight `days` days after `instant`'s date. */
export function addDaysInZone(instant: Date, days: number, timeZone: string): Date {
  const parts = localParts(instant, timeZone);
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + days));
  const shiftedParts = localParts(shifted, "UTC");
  return zonedTimeToUtc(
    { year: shiftedParts.year, month: shiftedParts.month, day: shiftedParts.day, hour: 0, minute: 0 },
    timeZone,
  );
}

/** "GMT+5:30"-style label for a zone at an instant. */
export function offsetLabel(timeZone: string, instant: Date): string {
  const total = timeZoneOffsetMinutes(timeZone, instant);
  const sign = total < 0 ? "-" : "+";
  const abs = Math.abs(total);
  const hours = Math.floor(abs / 60);
  const minutes = abs % 60;
  return minutes === 0
    ? `GMT${sign}${hours}`
    : `GMT${sign}${hours}:${String(minutes).padStart(2, "0")}`;
}

/** Formats an instant in a zone (Intl wrapper with safe defaults). */
export function formatInZone(
  instant: Date,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone }).format(instant);
}

/** Local "YYYY-MM-DD" day key of an instant in a zone. */
export function dayKeyInZone(instant: Date, timeZone: string): string {
  const parts = localParts(instant, timeZone);
  return `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`;
}

/** Parses "YYYY-MM-DD" into {year, month, day} (no instant math). */
export function parseDayKey(dayKey: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/** Minutes since local midnight for an instant in a zone. */
export function minutesOfDayInZone(instant: Date, timeZone: string): number {
  const parts = localParts(instant, timeZone);
  return parts.hour * 60 + parts.minute;
}

/**
 * Resolves the observer's most likely zone — explicit preference first, then
 * the browser, then UTC. Used for display defaults only; storage is always UTC.
 */
export function browserTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isTimeZone(zone) ? zone : "UTC";
  } catch {
    return "UTC";
  }
}
