import { localParts, zonedTimeToUtc } from "@/lib/calendar/tz";

/** Time on Home: always in the zone the user saved, whatever the browser's is. */

export type HomeClock = ReturnType<typeof homeClock>;

export function homeClock(timeZone: string, hour12: boolean, now: number) {
  const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { ...options, timeZone });
  const timeOf = format({ hour: "numeric", minute: "2-digit", ...(hour12 ? { hour12: true } : { hourCycle: "h23" }) });
  const weekday = format({ weekday: "long" });
  const short = format({ weekday: "short" });
  const date = format({ month: "short", day: "numeric" });
  const today = localParts(new Date(now), timeZone);
  const dayNumber = (parts: { year: number; month: number; day: number }) => Date.UTC(parts.year, parts.month - 1, parts.day) / 86_400_000;
  const distance = (iso: string) => dayNumber(localParts(new Date(iso), timeZone)) - dayNumber(today);
  const time = (iso: string) => timeOf.format(new Date(iso));
  const day = (iso: string) => {
    const days = distance(iso);
    if (days === 0) return "today";
    if (days === 1) return "tomorrow";
    if (days === -1) return "yesterday";
    return days > 0 && days < 7 ? weekday.format(new Date(iso)) : date.format(new Date(iso));
  };
  return {
    timeZone,
    hour12,
    hour: today.hour,
    dateLabel: format({ weekday: "long", month: "long", day: "numeric" }).format(now),
    time,
    /** "today", "tomorrow", a weekday, or a date. */
    day,
    when: (iso: string) => `${day(iso)} at ${time(iso)}`,
    /** For lists of what came in: a time today, then the weekday, then the date. */
    brief: (iso: string) => {
      const days = distance(iso);
      return days === 0 ? time(iso) : days > -7 && days < 7 ? short.format(new Date(iso)) : date.format(new Date(iso));
    },
    /** A date without a time, as all-day events have. */
    dayOfKey: (key: string) => {
      const days = Date.parse(`${key}T00:00:00Z`) / 86_400_000 - dayNumber(today);
      if (days === 1) return "tomorrow";
      return new Intl.DateTimeFormat("en-US", { timeZone: "UTC", ...(days < 7 ? { weekday: "long" } : { month: "short", day: "numeric" }) }).format(Date.parse(`${key}T00:00:00Z`));
    },
    /** For <input type="datetime-local">, which knows no zones. */
    toInput: (iso: string) => {
      const at = localParts(new Date(iso), timeZone);
      const pad = (value: number) => String(value).padStart(2, "0");
      return `${at.year}-${pad(at.month)}-${pad(at.day)}T${pad(at.hour)}:${pad(at.minute)}`;
    },
    fromInput: (value: string): string | null => {
      const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(value);
      if (!match) return null;
      const [year, month, dayOfMonth, hour, minute] = match.slice(1).map(Number) as [number, number, number, number, number];
      return zonedTimeToUtc({ year, month, day: dayOfMonth, hour, minute }, timeZone).toISOString();
    },
    /** Nine in the morning, so many days from now. */
    morning: (days: number) => {
      const at = new Date(Date.UTC(today.year, today.month - 1, today.day + days));
      return zonedTimeToUtc({ year: at.getUTCFullYear(), month: at.getUTCMonth() + 1, day: at.getUTCDate(), hour: 9, minute: 0 }, timeZone).toISOString();
    },
    weekday: today.weekday,
  };
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
