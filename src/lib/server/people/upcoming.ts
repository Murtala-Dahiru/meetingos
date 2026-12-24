import type { Prisma } from "@prisma/client";
import { eventHref } from "@/lib/calendar/model";
import { expandRows, rangeWhere } from "@/lib/server/calendar/occurrences";
import { visibleEventsWhere } from "@/lib/server/calendar/queries";
import { prisma } from "@/lib/server/db";
import { emailsOf } from "./access";

export interface UpcomingMeeting {
  /** Unique per date: a repeating event can appear more than once. */
  key: string;
  title: string;
  startUtc: string;
  endUtc: string;
  href: string;
  /** Set when the meeting has a room in MeetingOS or an outside video link. */
  joinHref: string | null;
  meetingRecordId: string | null;
  isRecurring: boolean;
  /** Addresses of the other people, lowercase. */
  emails: string[];
}

/**
 * Confirmed meetings of the next 60 days with other people in them, or only
 * those with one of `emails`. Its own query, not the calendar's: a list of
 * people needs four facts per event, and asked by condition they come at once.
 */
export async function upcomingMeetings(viewer: { id: string; email: string }, emails?: string[]): Promise<UpcomingMeeting[]> {
  if (emails?.length === 0) return [];
  const now = new Date();
  const end = new Date(now.getTime() + 60 * 86_400_000);
  const wanted = emails ? new Set(emails.map((email) => email.toLowerCase())) : null;
  const where: Prisma.CalendarEventWhereInput = {
    AND: [await visibleEventsWhere(viewer.id, viewer.email.toLowerCase()), { OR: rangeWhere(now, end) }],
    status: "confirmed",
    isAllDay: false,
    participants: { some: wanted ? { emailAddress: { in: [...wanted] } } : {} },
  };
  const [rows, participants, exceptions, records] = await Promise.all([
    prisma.calendarEvent.findMany({ where }),
    prisma.eventParticipant.findMany({ where: { event: where, ...(wanted ? { emailAddress: { in: [...wanted] } } : {}) }, select: { eventId: true, emailAddress: true } }),
    prisma.eventException.findMany({ where: { seriesEvent: where } }),
    prisma.meetingRecord.findMany({ where: { calendarEvent: where }, select: { id: true, calendarEventId: true } }),
  ]);
  const people = new Map<string, string[]>();
  for (const item of participants) people.set(item.eventId, [...(people.get(item.eventId) ?? []), item.emailAddress.toLowerCase()]);
  const recordOf = new Map(records.map((item) => [item.calendarEventId, item.id]));
  return expandRows(rows, exceptions, now, end)
    .sort((a, b) => a.startUtc.getTime() - b.startUtc.getTime())
    .slice(0, 400)
    .map(({ row, patch, startUtc, endUtc, occurrenceStartUtc }) => {
      const recordId = recordOf.get(row.id) ?? null;
      const at = occurrenceStartUtc.toISOString();
      const link = patch.videoUrl !== undefined ? patch.videoUrl : row.videoUrl;
      return {
        key: `${row.id}:${at}`,
        title: patch.title ?? row.title,
        startUtc: startUtc.toISOString(),
        endUtc: endUtc.toISOString(),
        href: recordId && !row.recurrenceFreq ? `/meetings/${recordId}` : eventHref(row.id, at),
        joinHref: row.videoProvider === "meetingos" && recordId ? `/meetings/join/${recordId}` : link && /^https:\/\//.test(link) ? link : null,
        meetingRecordId: recordId,
        isRecurring: row.recurrenceFreq !== null || row.providerSeriesId !== null,
        emails: people.get(row.id) ?? [],
      };
    });
}

/** Every address of the user's active contacts, with the contact it belongs to. */
export async function contactsByEmail(userId: string): Promise<Map<string, { id: string; name: string; avatarToken: string }>> {
  const contacts = await prisma.contact.findMany({
    where: { userId, archivedAt: null, mergedIntoId: null },
    select: { id: true, name: true, avatarToken: true, emailAddress: true, identities: { where: { kind: "email" }, select: { kind: true, value: true } } },
  });
  return new Map(contacts.flatMap((contact) => emailsOf(contact).map((email) => [email, { id: contact.id, name: contact.name, avatarToken: contact.avatarToken }] as const)));
}
