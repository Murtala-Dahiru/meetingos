import type { ParsedRequest } from "@/lib/calendar/parse-request";
import { dayKeyInZone, minutesOfDayInZone, shiftDayKey, weekdayOfDayKey } from "@/lib/calendar/tz";
import type { SuggestTimesResult } from "@/lib/server/calendar/suggest";
import { prisma } from "@/lib/server/db";
import { HOLDS_TIME, getBookingSlots } from "./service";

/**
 * Bookings in the words of the host: "an intro call with Ada on Friday",
 * "cancel my call with Ada". It only finds and proposes. Booking, moving and
 * cancelling are separate actions that the host confirms.
 */

export interface PlannedType {
  slug: string;
  name: string;
  durationMinutes: number;
}

export interface FoundBooking {
  id: string;
  guestName: string;
  typeName: string;
  startUtc: string;
  endUtc: string;
}

/** The booking link whose full name the request contains. */
export async function mentionedType(userId: string, text: string, now = new Date()): Promise<PlannedType | null> {
  const types = await prisma.meetingType.findMany({
    where: { userId, isActive: true, archivedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
    select: { slug: true, name: true, durationMinutes: true },
  });
  const spoken = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ")} `;
  const matches = types.filter((type) => spoken.includes(` ${type.name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `));
  return matches.sort((a, b) => b.name.length - a.name.length)[0] ?? null;
}

/** The link's own open times that fit the request, at most two a day. */
export async function timesForType(bookingSlug: string, type: PlannedType, parsed: ParsedRequest, part: { after?: number; before?: number } | null, timeZone: string, now = new Date()): Promise<SuggestTimesResult> {
  const result = await getBookingSlots(bookingSlug, type.slug, 60, { asHost: true });
  const from = parsed.days?.from ?? dayKeyInZone(now, timeZone);
  const to = parsed.days?.to ?? shiftDayKey(from, 7);
  const after = parsed.after ?? part?.after ?? 0;
  const before = parsed.before ?? part?.before ?? 1440;
  // A few choices spread over each day, not neighbouring quarter hours.
  const perDay = from === to ? 5 : 2;
  const apart = Math.max(60, type.durationMinutes) * 60_000;
  const picked = new Map<string, number[]>();
  const slots = (result.ok ? result.data.days.flatMap((day) => day.slots) : [])
    .filter((slot) => {
      const day = dayKeyInZone(new Date(slot.startUtc), timeZone);
      const start = minutesOfDayInZone(new Date(slot.startUtc), timeZone);
      if (day < from || day > to) return false;
      if (parsed.weekdays.length && !parsed.weekdays.includes(weekdayOfDayKey(day))) return false;
      if (parsed.time !== null ? start !== parsed.time : start < after || start + type.durationMinutes > before) return false;
      const chosen = picked.get(day) ?? [];
      const at = Date.parse(slot.startUtc);
      if (chosen.length >= perDay || at - (chosen.at(-1) ?? 0) < apart) return false;
      picked.set(day, [...chosen, at]);
      return true;
    })
    .slice(0, 6)
    .map((slot) => ({ ...slot, reasons: [`Open for ${type.name}`], people: [] }));
  return { slots, timeZone, coverage: "own", note: "Times follow the hours and limits of this booking link.", staleCalendars: [], timeOff: [] };
}

const CHANGE = /^\s*(?:please\s+|can you\s+|could you\s+)?(cancel|call off|reschedule|move|postpone)\b/i;

export const changeIntent = (text: string): "cancel" | "move" | null => {
  const verb = CHANGE.exec(text)?.[1]?.toLowerCase();
  return verb ? (/cancel|call off/.test(verb) ? "cancel" : "move") : null;
};

export async function findBookings(userId: string, who: string[], now = new Date()): Promise<FoundBooking[]> {
  const rows = await prisma.booking.findMany({
    where: { organizerUserId: userId, status: { in: HOLDS_TIME }, eventStartUtc: { gt: now }, event: { deletedAt: null } },
    include: { meetingType: { select: { name: true } }, event: { select: { startUtc: true, endUtc: true } } },
    orderBy: { eventStartUtc: "asc" },
    take: 200,
  });
  const terms = who.map((item) => item.toLowerCase().trim()).filter(Boolean);
  const fits = (row: (typeof rows)[number]) => {
    const words = row.guestName.toLowerCase().split(/[\s-]+/);
    return terms.some((term) => term === row.guestEmail || term.split(/\s+/).every((part) => words.some((word) => word.startsWith(part))));
  };
  return rows
    .filter((row) => terms.length > 0 && fits(row))
    .slice(0, 5)
    .map((row) => ({ id: row.id, guestName: row.guestName, typeName: row.meetingType.name, startUtc: row.event.startUtc.toISOString(), endUtc: row.event.endUtc.toISOString() }));
}
