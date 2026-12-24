import type { CalendarEvent, EventException, EventParticipant } from "@prisma/client";
import { allDayRange, localParts } from "@/lib/calendar/tz";
import { decodeRecurrence, type RecurrenceSpec } from "./recurrence";
import { parsePatch } from "./occurrences";

/**
 * RFC 5545 files for invitations and "add to calendar".
 *
 * A repeating event needs its zone, not just UTC instants, or it drifts by an
 * hour at every clock change. The zone is written as a VTIMEZONE built from
 * the platform's own data for the years around the event.
 */

export interface IcsEventInput {
  uid: string;
  sequence?: number;
  title: string;
  description?: string;
  location?: string;
  url?: string | null;
  startUtc: Date;
  endUtc: Date;
  isAllDay: boolean;
  timeZone: string;
  organizer?: { email: string; name: string };
  attendees?: { email: string; name: string; optional?: boolean }[];
  status: "CONFIRMED" | "CANCELLED" | "TENTATIVE";
  recurrence?: RecurrenceSpec | null;
  exceptions?: Pick<EventException, "kind" | "occurrenceStartUtc" | "patchJson">[];
  method?: "REQUEST" | "CANCEL" | "PUBLISH";
}

const pad = (value: number) => String(value).padStart(2, "0");
const utcStamp = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");
const dateStamp = (dayKey: string) => dayKey.replace(/-/g, "");

function localStamp(date: Date, timeZone: string): string {
  const parts = localParts(date, timeZone);
  return `${parts.year}${pad(parts.month)}${pad(parts.day)}T${pad(parts.hour)}${pad(parts.minute)}${pad(parts.second)}`;
}

function text(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/([,;])/g, "\\$1").replace(/\r?\n/g, "\\n");
}

/** Parameter values are quoted; quotes and line breaks can't be escaped there. */
function parameter(value: string): string {
  return `"${value.replace(/["\r\n]/g, " ").trim()}"`;
}

/** Folds at 75 octets without splitting a multi-byte character. */
function fold(line: string): string {
  const pieces: string[] = [];
  let current = "";
  let size = 0;
  for (const character of line) {
    const bytes = Buffer.byteLength(character);
    if (size + bytes > 74) {
      pieces.push(current);
      current = "";
      size = 1;
    }
    current += character;
    size += bytes;
  }
  return [...pieces, current].join("\r\n ");
}

function offsetMinutes(timeZone: string, at: number): number {
  const parts = localParts(new Date(at), timeZone);
  return Math.round((Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - at) / 60_000);
}

const offsetText = (minutes: number) => {
  const absolute = Math.abs(minutes);
  return `${minutes < 0 ? "-" : "+"}${pad(Math.floor(absolute / 60))}${pad(absolute % 60)}`;
};

function vtimezone(timeZone: string, around: Date, years: number): string[] {
  const from = Date.UTC(around.getUTCFullYear() - 1, 0, 1);
  const to = Date.UTC(around.getUTCFullYear() + years, 0, 1);
  const lines = ["BEGIN:VTIMEZONE", `TZID:${timeZone}`];
  const observance = (start: string, before: number, after: number) => {
    const kind = after > before ? "DAYLIGHT" : "STANDARD";
    lines.push(`BEGIN:${kind}`, `DTSTART:${start}`, `TZOFFSETFROM:${offsetText(before)}`, `TZOFFSETTO:${offsetText(after)}`, `END:${kind}`);
  };
  let previous = offsetMinutes(timeZone, from);
  observance(utcStamp(new Date(from + previous * 60_000)).slice(0, -1), previous, previous);
  for (let day = from; day < to; day += 86_400_000) {
    const next = offsetMinutes(timeZone, day + 86_400_000);
    if (next === previous) continue;
    let [low, high] = [day, day + 86_400_000];
    while (high - low > 60_000) {
      const middle = Math.floor((low + high) / 120_000) * 60_000;
      if (offsetMinutes(timeZone, middle) === previous) low = middle;
      else high = middle;
    }
    // Onset is written in the wall clock that was valid until then.
    observance(utcStamp(new Date(high + previous * 60_000)).slice(0, -1), previous, next);
    previous = next;
  }
  lines.push("END:VTIMEZONE");
  return lines;
}

/** RRULE value of a series. UNTIL is an instant for timed series, a date otherwise. */
export function toRrule(spec: RecurrenceSpec, series: { startUtc: Date; timeZone: string; isAllDay: boolean }): string {
  const parts = [`FREQ=${spec.freq.toUpperCase()}`];
  if (spec.interval > 1) parts.push(`INTERVAL=${spec.interval}`);
  if (spec.freq === "weekly" && spec.byDay?.length) parts.push(`BYDAY=${spec.byDay.join(",")}`);
  if (spec.count) parts.push(`COUNT=${spec.count}`);
  else if (spec.until) {
    if (series.isAllDay) parts.push(`UNTIL=${dateStamp(spec.until)}`);
    else {
      const guess = Date.parse(`${spec.until}T23:59:59Z`);
      parts.push(`UNTIL=${utcStamp(new Date(guess - offsetMinutes(series.timeZone, guess) * 60_000))}`);
    }
  }
  return parts.join(";");
}

/** Reads an RRULE MeetingOS can represent; null for anything richer. */
export function parseRrule(rule: string, timeZone: string): RecurrenceSpec | null {
  const parts = Object.fromEntries(
    rule
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((part) => part.split("=") as [string, string]),
  );
  const freq = parts.FREQ?.toLowerCase();
  const known = new Set(["FREQ", "INTERVAL", "BYDAY", "COUNT", "UNTIL", "WKST"]);
  if (Object.keys(parts).some((key) => !known.has(key))) return null;
  if (freq !== "daily" && freq !== "weekly" && freq !== "monthly" && freq !== "yearly") return null;
  const interval = Number(parts.INTERVAL ?? 1);
  const byDay = parts.BYDAY?.split(",");
  if (byDay && (freq !== "weekly" || byDay.some((day) => !/^(MO|TU|WE|TH|FR|SA|SU)$/.test(day)))) return null;
  let until: string | undefined;
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})Z)?$/.exec(parts.UNTIL ?? "");
  if (parts.UNTIL && !match) return null;
  if (match) {
    if (match[4]) {
      const at = Date.UTC(+match[1]!, +match[2]! - 1, +match[3]!, +match[4]!, +match[5]!, +match[6]!);
      until = localStamp(new Date(at), timeZone).slice(0, 8).replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");
    } else until = `${match[1]}-${match[2]}-${match[3]}`;
  }
  return {
    freq: freq === "yearly" ? "monthly" : freq,
    interval: freq === "yearly" ? interval * 12 : interval,
    byDay,
    count: parts.COUNT ? Number(parts.COUNT) : undefined,
    until,
  };
}

export function buildIcs(event: IcsEventInput): string {
  const zoned = !event.isAllDay && Boolean(event.recurrence);
  const method = event.method ?? (event.status === "CANCELLED" ? "CANCEL" : "REQUEST");
  const at = (name: string, instant: Date) => {
    if (event.isAllDay) return `${name};VALUE=DATE:${dateStamp(allDayRange(instant, instant, event.timeZone).startKey)}`;
    return zoned ? `${name};TZID=${event.timeZone}:${localStamp(instant, event.timeZone)}` : `${name}:${utcStamp(instant)}`;
  };
  const stamp = utcStamp(new Date());

  const body = (values: {
    startUtc: Date;
    endUtc: Date;
    title: string;
    description?: string;
    location?: string;
    extra: string[];
  }) => {
    const end = event.isAllDay
      ? `DTEND;VALUE=DATE:${dateStamp(allDayRange(values.startUtc, values.endUtc, event.timeZone).endKey)}`
      : at("DTEND", values.endUtc);
    return [
      "BEGIN:VEVENT",
      `UID:${event.uid}`,
      `SEQUENCE:${event.sequence ?? 0}`,
      `DTSTAMP:${stamp}`,
      at("DTSTART", values.startUtc),
      end,
      `SUMMARY:${text(values.title)}`,
      ...(values.description ? [`DESCRIPTION:${text(values.description)}`] : []),
      ...(values.location ? [`LOCATION:${text(values.location)}`] : []),
      ...(event.url ? [`URL:${event.url}`] : []),
      ...(event.organizer ? [`ORGANIZER;CN=${parameter(event.organizer.name)}:mailto:${event.organizer.email}`] : []),
      ...(event.attendees ?? []).map(
        (attendee) =>
          `ATTENDEE;CN=${parameter(attendee.name)};ROLE=${attendee.optional ? "OPT" : "REQ"}-PARTICIPANT;RSVP=TRUE:mailto:${attendee.email}`,
      ),
      ...values.extra,
      `STATUS:${event.status}`,
      "END:VEVENT",
    ];
  };

  const exceptions = event.recurrence ? (event.exceptions ?? []) : [];
  const duration = event.endUtc.getTime() - event.startUtc.getTime();
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//MeetingOS//Calendar//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    ...(zoned ? vtimezone(event.timeZone, event.startUtc, 6) : []),
    ...body({
      ...event,
      extra: event.recurrence
        ? [
            `RRULE:${toRrule(event.recurrence, event)}`,
            ...exceptions.filter((item) => item.kind === "cancelled").map((item) => at("EXDATE", item.occurrenceStartUtc)),
          ]
        : [],
    }),
    ...exceptions
      .filter((item) => item.kind === "modified")
      .flatMap((item) => {
        const patch = parsePatch(item.patchJson);
        const startUtc = patch.startUtc ? new Date(patch.startUtc) : item.occurrenceStartUtc;
        return body({
          startUtc,
          endUtc: patch.endUtc ? new Date(patch.endUtc) : new Date(startUtc.getTime() + duration),
          title: patch.title ?? event.title,
          description: patch.description ?? event.description,
          location: patch.location ?? event.location,
          extra: [at("RECURRENCE-ID", item.occurrenceStartUtc)],
        });
      }),
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

/** .ics input of a stored event. `attendee` limits the list to one recipient. */
export function icsInputFor(
  event: CalendarEvent & { participants: EventParticipant[]; exceptions: EventException[] },
  options: { method?: IcsEventInput["method"]; url?: string | null; attendee?: string } = {},
): IcsEventInput {
  const organizer = event.participants.find((participant) => participant.role === "organizer");
  return {
    uid: `${event.id}@meetingos`,
    sequence: event.icsSequence,
    title: event.title,
    description: event.description,
    location: event.location || (options.url ? "Online" : ""),
    url: options.url ?? event.videoUrl,
    startUtc: event.startUtc,
    endUtc: event.endUtc,
    isAllDay: event.isAllDay,
    timeZone: event.timeZone,
    organizer: organizer ? { email: organizer.emailAddress, name: organizer.name } : undefined,
    attendees: event.participants
      .filter((participant) => participant.role !== "organizer")
      .filter((participant) => !options.attendee || participant.emailAddress === options.attendee)
      .map((participant) => ({
        email: participant.emailAddress,
        name: participant.name,
        optional: participant.role === "optional",
      })),
    status: event.status === "cancelled" ? "CANCELLED" : event.status === "tentative" ? "TENTATIVE" : "CONFIRMED",
    recurrence: decodeRecurrence(event),
    exceptions: event.exceptions,
    method: options.method,
  };
}
