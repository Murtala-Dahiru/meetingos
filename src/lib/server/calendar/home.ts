/**
 * Home calendar snapshot — today's agenda, upcoming events, scheduling
 * conflicts, and pending invitations, assembled server-side through the
 * same queries the Calendar module uses (no duplicated logic).
 */

import { prisma } from "@/lib/server/db";
import { getConflicts, getUpcomingOccurrences } from "./queries";
import { ensureSchedulingPreference } from "./context";
import { formatInZone } from "@/lib/calendar/tz";
import type { CalendarEventView } from "@/lib/calendar/model";

export interface HomeEventItem {
  id: string;
  occurrenceStartUtc: string;
  title: string;
  startUtc: string;
  endUtc: string;
  timeLabel: string;
  isAllDay: boolean;
  isDevelopment: boolean;
  location: string;
  meetingRecordId: string | null;
  status: string;
}

export interface HomeCalendarSnapshot {
  timeZone: string;
  today: HomeEventItem[];
  upcoming: HomeEventItem[];
  conflicts: { aTitle: string; bTitle: string; overlapLabel: string; aId: string; bId: string }[];
  pendingInvitations: { eventId: string; title: string; timeLabel: string; organizer: string }[];
}

function toItem(view: CalendarEventView, timeZone: string): HomeEventItem {
  return {
    id: view.id,
    occurrenceStartUtc: view.occurrenceStartUtc,
    title: view.title,
    startUtc: view.startUtc,
    endUtc: view.endUtc,
    timeLabel: view.isAllDay
      ? "All day"
      : formatInZone(new Date(view.startUtc), timeZone, { hour: "numeric", minute: "2-digit" }),
    isAllDay: view.isAllDay,
    isDevelopment: view.isDevelopment,
    location: view.location,
    meetingRecordId: view.meetingRecordId,
    status: view.status,
  };
}

export async function getHomeCalendarSnapshot(userId: string): Promise<HomeCalendarSnapshot> {
  const preference = await ensureSchedulingPreference(userId);
  const timeZone = preference.timeZone;
  const now = new Date();

  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const [todayOccurrences, upcomingOccurrences, conflicts] = await Promise.all([
    getUpcomingOccurrences(userId, new Date(dayStart.getTime() - 12 * 3_600_000), 40).then((views) =>
      views.filter((view) => new Date(view.startUtc) < dayEnd),
    ),
    getUpcomingOccurrences(userId, now, 6),
    getConflicts(userId, dayStart, dayEnd),
  ]);

  const pendingInvitations = await prisma.eventParticipant.findMany({
    where: {
      emailAddress: await prisma.user
        .findUnique({ where: { id: userId }, select: { email: true } })
        .then((user) => user?.email ?? ""),
      rsvp: "pending",
      event: { deletedAt: null, status: "confirmed", startUtc: { gte: now }, ownerUserId: { not: userId } },
    },
    include: { event: { include: { participants: true } } },
    orderBy: { event: { startUtc: "asc" } },
    take: 5,
  });

  const toItemFromView = (view: CalendarEventView) => toItem(view, timeZone);

  return {
    timeZone,
    today: todayOccurrences.map(toItemFromView),
    upcoming: upcomingOccurrences
      .filter((view) => new Date(view.startUtc) >= dayEnd)
      .slice(0, 5)
      .map(toItemFromView),
    conflicts: conflicts.map((conflict) => ({
      aTitle: conflict.a.title,
      bTitle: conflict.b.title,
      aId: conflict.a.id,
      bId: conflict.b.id,
      overlapLabel: formatInZone(new Date(conflict.overlapStartUtc), timeZone, {
        hour: "numeric",
        minute: "2-digit",
      }),
    })),
    pendingInvitations: pendingInvitations.map((participant) => ({
      eventId: participant.eventId,
      title: participant.event.title,
      timeLabel: formatInZone(participant.event.startUtc, timeZone, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
      organizer:
        participant.event.participants.find((candidate) => candidate.role === "organizer")?.name ?? "Your host",
    })),
  };
}
