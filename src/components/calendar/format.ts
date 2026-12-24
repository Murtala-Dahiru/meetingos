import type { CSSProperties } from "react";
import type { CalendarEventView } from "@/lib/calendar/model";
import { formatInZone } from "@/lib/calendar/tz";

/** How the calendar writes dates and times: one place, one style. */

export interface Clock {
  zone: string;
  hour12: boolean;
}

export function timeText(value: string | Date, { zone, hour12 }: Clock): string {
  const date = typeof value === "string" ? new Date(value) : value;
  const text = formatInZone(date, zone, { hour: "numeric", minute: "2-digit", hourCycle: hour12 ? "h12" : "h23" });
  return hour12 ? text.replace(":00", "").replace(/\s?AM/, " am").replace(/\s?PM/, " pm") : text;
}

export function timeRange(event: Pick<CalendarEventView, "startUtc" | "endUtc">, clock: Clock): string {
  const [start, end] = [timeText(event.startUtc, clock), timeText(event.endUtc, clock)];
  const suffix = / (am|pm)$/;
  return clock.hour12 && start.match(suffix)?.[1] === end.match(suffix)?.[1] ? `${start.replace(suffix, "")} – ${end}` : `${start} – ${end}`;
}

/** Formats a calendar date, which has no zone of its own. */
export function dayText(dayKey: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" }).format(new Date(`${dayKey}T12:00:00Z`));
}

export function durationText(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  if (hours >= 24 && minutes % 1440 === 0) return `${minutes / 1440} day${minutes === 1440 ? "" : "s"}`;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export const minutesOf = (event: Pick<CalendarEventView, "startUtc" | "endUtc">) =>
  Math.round((Date.parse(event.endUtc) - Date.parse(event.startUtc)) / 60_000);

export const zoneName = (zone: string) => zone.split("/").pop()!.replace(/_/g, " ");

export function relativeTime(iso: string, now: number): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}

/** Color of a calendar as a CSS variable, so one set of classes fits all. */
export const colorStyle = (token: string): CSSProperties =>
  ({ "--c": `var(--color-${token === "brand" ? "brand-600" : token === "invited" ? "muted-foreground" : token})` }) as CSSProperties;

export const needsReply = (event: CalendarEventView) => event.access === "guest" && (event.myRsvp === "pending" || event.myRsvp === "unknown");

/**
 * Look of an event: a sheet tinted with its calendar's ink and a rule at the
 * edge. Outline only while it isn't settled (a draft, or an open invitation).
 */
export function eventLook(event: CalendarEventView): string {
  if (event.myRsvp === "declined") return "border border-border bg-background text-subtle-foreground line-through";
  if (event.status === "tentative" || needsReply(event)) {
    return "border border-dashed border-[color-mix(in_oklab,var(--c)_65%,transparent)] bg-background text-foreground";
  }
  if (event.showAs === "free") return "border border-[color-mix(in_oklab,var(--c)_35%,var(--color-background))] bg-background text-foreground";
  return "bg-[color-mix(in_oklab,var(--c)_13%,var(--color-background))] text-foreground";
}

export function describeEvent(event: CalendarEventView, clock: Clock): string {
  const day = formatInZone(new Date(event.startUtc), event.isAllDay ? event.timeZone : clock.zone, { weekday: "long", month: "long", day: "numeric" });
  return [
    event.title,
    day,
    event.isAllDay ? "all day" : timeRange(event, clock),
    event.location || null,
    event.status === "tentative" ? "tentative" : null,
    needsReply(event) ? "awaiting your reply" : null,
    event.calendarName ? `${event.calendarName} calendar` : null,
  ]
    .filter(Boolean)
    .join(", ");
}
