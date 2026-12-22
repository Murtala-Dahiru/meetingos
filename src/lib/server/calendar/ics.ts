/**
 * RFC 5545 calendar invitation text for email attachments. Minimal, correct
 * subset: VEVENT with UTC instants (or all-day dates), organizer/attendees,
 * status, and RRULE for series.
 */

import { createHmac } from "node:crypto";
import type { RecurrenceSpec } from "./recurrence";

/** Stateless signed download token for a public .ics route (event-scoped). */
export function icsTokenFor(eventId: string): string {
  return createHmac("sha256", process.env.APP_ENCRYPTION_KEY ?? "")
    .update(`ics:${eventId}`)
    .digest("hex")
    .slice(0, 40);
}

export function verifyIcsToken(eventId: string, token: string): boolean {
  return icsTokenFor(eventId) === token;
}

export interface IcsEventInput {
  uid: string;
  title: string;
  description?: string;
  location?: string;
  startUtc: Date;
  endUtc: Date;
  isAllDay: boolean;
  timeZone: string;
  organizer?: { email: string; name: string };
  attendees?: { email: string; name: string }[];
  status: "CONFIRMED" | "CANCELLED" | "TENTATIVE";
  recurrence?: RecurrenceSpec;
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function utcStamp(date: Date): string {
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function allDayStamp(date: Date): string {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`;
}

function escapeText(value: string): string {
  return value.replace(/([,;\\])/g, "\\$1").replace(/\n/g, "\\n");
}

function foldLine(line: string): string {
  if (line.length <= 73) return line;
  const chunks: string[] = [];
  let remaining = line;
  chunks.push(remaining.slice(0, 73));
  remaining = remaining.slice(73);
  while (remaining.length > 0) {
    chunks.push(` ${remaining.slice(0, 72)}`);
    remaining = remaining.slice(72);
  }
  return chunks.join("\r\n");
}

const DAY_CODES: Record<string, string> = { daily: "DAILY", weekly: "WEEKLY", monthly: "MONTHLY" };

export function buildIcs(event: IcsEventInput): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "PRODID:-//MeetingOS//Calendar//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    "METHOD:REQUEST",
    "BEGIN:VEVENT",
    `UID:${event.uid}`,
    `DTSTAMP:${utcStamp(new Date())}`,
    event.isAllDay
      ? `DTSTART;VALUE=DATE:${allDayStamp(event.startUtc)}`
      : `DTSTART:${utcStamp(event.startUtc)}`,
    event.isAllDay
      ? `DTEND;VALUE=DATE:${allDayStamp(event.endUtc)}`
      : `DTEND:${utcStamp(event.endUtc)}`,
    foldLine(`SUMMARY:${escapeText(event.title)}`),
  ];
  if (event.description) lines.push(foldLine(`DESCRIPTION:${escapeText(event.description)}`));
  if (event.location) lines.push(foldLine(`LOCATION:${escapeText(event.location)}`));
  if (event.organizer) {
    lines.push(foldLine(`ORGANIZER;CN=${escapeText(event.organizer.name)}:mailto:${event.organizer.email}`));
  }
  for (const attendee of event.attendees ?? []) {
    lines.push(
      foldLine(`ATTENDEE;CN=${escapeText(attendee.name)};ROLE=REQ-PARTICIPANT;RSVP=TRUE:mailto:${attendee.email}`),
    );
  }
  if (event.recurrence) {
    const parts: string[] = [`FREQ=${DAY_CODES[event.recurrence.freq] ?? "DAILY"}`];
    if (event.recurrence.interval > 1) parts.push(`INTERVAL=${event.recurrence.interval}`);
    if (event.recurrence.byDay?.length) parts.push(`BYDAY=${event.recurrence.byDay.join(",")}`);
    if (event.recurrence.count) parts.push(`COUNT=${event.recurrence.count}`);
    if (event.recurrence.until) parts.push(`UNTIL=${event.recurrence.until.replace(/-/g, "")}T235959Z`);
    lines.push(`RRULE:${parts.join(";")}`);
  }
  lines.push(`STATUS:${event.status}`);
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.join("\r\n");
}
