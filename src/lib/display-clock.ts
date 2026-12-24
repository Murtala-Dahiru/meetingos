import { browserTimeZone, dayKeyInZone, dayKeyMinuteToUtc, daysBetween, localParts, minutesOfDayInZone, parseDayKey, shiftDayKey } from "@/lib/calendar/tz";

/**
 * The clock every screen shows: the account's time zone and its choice of 12 or
 * 24 hours, so Meetings, Home, Calendar and People never name different times
 * for one meeting while somebody travels. Guests get their own device's clock.
 * It belongs to one browser: the server renders no times (see LocalTime).
 */
let zone: string | null = null;
let hour12: boolean | undefined;

export function setDisplayClock(timeZone: string | null, timeFormat: "12h" | "24h" | null) {
  if (typeof window === "undefined") return;
  zone = timeZone;
  hour12 = timeFormat ? timeFormat === "12h" : undefined;
}

export const displayZone = (): string => zone ?? browserTimeZone();

/** A moment in words, as the reader's clock and language have it. */
export function showTime(at: string | number | Date, options: Intl.DateTimeFormatOptions): string {
  const withClock = options.hour !== undefined || options.timeStyle !== undefined;
  return new Date(at).toLocaleString([], { timeZone: displayZone(), ...(withClock && hour12 !== undefined ? { hour12 } : {}), ...options });
}

/** "2026-12-24", the day it is there. */
export const displayDay = (at: string | number | Date): string => dayKeyInZone(new Date(at), displayZone());
export const displayYear = (at: string | number | Date): number => localParts(new Date(at), displayZone()).year;
/** Calendar days from `now` to `at`, not 24-hour spans: tomorrow at 9 is 1 all day. */
export const daysAway = (at: string | number | Date, now: number): number => daysBetween(displayDay(now), displayDay(at));

/** A minute of a day that many days after `now`. */
export const minuteOfDay = (now: Date, days: number, minute: number): Date => dayKeyMinuteToUtc(shiftDayKey(displayDay(now), days), minute, displayZone());

const pad = (value: number) => String(value).padStart(2, "0");

/** Value for <input type="datetime-local">. */
export function toLocalInput(at: Date): string {
  const minute = minutesOfDayInZone(at, displayZone());
  return `${displayDay(at)}T${pad(Math.floor(minute / 60))}:${pad(minute % 60)}`;
}

/** What was typed there, or in a date and a time field joined by "T". */
export function fromLocalInput(value: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(value);
  const [day, hours, minutes] = match ? [match[1]!, Number(match[2]), Number(match[3])] : ["", 0, 0];
  if (!parseDayKey(day) || hours > 23 || minutes > 59) return null;
  return dayKeyMinuteToUtc(day, hours * 60 + minutes, displayZone());
}
