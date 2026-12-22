/**
 * Home "Today" snapshot — one permission-aware aggregation across modules.
 *
 * Reads only canonical records through the modules' own query helpers
 * (calendar occurrences, inbox snapshot, meeting workspace data), assembles
 * the next-meeting card, the day timeline with free windows, priorities,
 * attention, and notifications. The Home page and /api/home/today share this
 * service so server render and background refresh see identical data.
 */

import { prisma } from "@/lib/server/db";
import { getUpcomingOccurrences, getConflicts } from "@/lib/server/calendar/queries";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { deliverDueReminders } from "@/lib/server/calendar/reminders";
import { getInboxSnapshotForHome } from "@/lib/server/inbox/queries";
import { formatInZone, minutesOfDayInZone, localParts } from "@/lib/calendar/tz";
import type { CalendarEventView } from "@/lib/calendar/model";
import { getPriorities, localDayBounds } from "@/lib/server/home/priorities";
import type { PriorityCategory, PriorityItem } from "@/lib/server/home/priorities";
import { getAttentionQueue } from "@/lib/server/home/attention";
import type { AttentionItem } from "@/lib/server/home/attention";

export interface TimelineItem {
  id: string;
  occurrenceStartUtc: string;
  title: string;
  startUtc: string;
  endUtc: string;
  timeLabel: string;
  durationMinutes: number;
  isAllDay: boolean;
  isDevelopment: boolean;
  location: string;
  meetingRecordId: string | null;
  status: string;
  /** Live right now (start passed, end not yet). */
  isLive: boolean;
  isPast: boolean;
  prepLabel: string | null;
}

export interface FreeWindow {
  startUtc: string;
  endUtc: string;
  label: string;
}

export interface NextMeetingCard {
  meetingRecordId: string | null;
  eventId: string;
  title: string;
  purpose: string | null;
  startUtc: string;
  endUtc: string;
  timeLabel: string;
  durationMinutes: number;
  meetingKind: string;
  isLive: boolean;
  startsInMinutes: number | null;
  participants: { name: string; role: string }[];
  participantCount: number;
  prep: {
    agendaPlanned: number;
    documents: number;
    openActions: number;
    ready: boolean;
  };
  outstandingActions: { id: string; title: string; dueAt: string | null; status: string }[];
}

export interface NotificationItem {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface BriefingFacts {
  meetingCount: number;
  firstMeeting: { title: string; timeLabel: string } | null;
  overdue: number;
  dueToday: number;
  unaccepted: number;
  pendingApprovals: number;
  unreadPriority: number;
  pendingInvitations: number;
  openFollowUps: number;
  conflicts: number;
}

export interface TodaySnapshot {
  generatedAt: string;
  timeZone: string;
  dateLabel: string;
  workspace: { organizationName: string | null };
  nextMeeting: NextMeetingCard | null;
  day: {
    items: TimelineItem[];
    freeWindows: FreeWindow[];
    upcoming: { id: string; title: string; timeLabel: string; href: string }[];
    conflicts: { aTitle: string; bTitle: string; overlapLabel: string }[];
    pendingInvitations: { eventId: string; title: string; timeLabel: string; organizer: string }[];
  };
  priorities: PriorityItem[];
  priorityCounts: Record<PriorityCategory, number>;
  attention: AttentionItem[];
  inbox: {
    unreadCount: number;
    priorityCount: number;
    openFollowUps: number;
    suggestedFollowUps: number;
    accountsConnected: number;
  } | null;
  notifications: { items: NotificationItem[]; unreadCount: number };
  briefingFacts: BriefingFacts;
}

// Practical display window for factual gaps between events (not a scheduling
// preference — just avoids advertising "free" in the middle of the night).
const WORKING_START_MINUTES = 7 * 60;
const WORKING_END_MINUTES = 21 * 60;
const FREE_WINDOW_MIN_MINUTES = 30;

function durationMinutes(startUtc: string, endUtc: string): number {
  return Math.max(0, Math.round((new Date(endUtc).getTime() - new Date(startUtc).getTime()) / 60_000));
}

function timeLabel(view: CalendarEventView, timeZone: string): string {
  return view.isAllDay
    ? "All day"
    : formatInZone(new Date(view.startUtc), timeZone, { hour: "numeric", minute: "2-digit" });
}

function toTimelineItem(
  view: CalendarEventView,
  timeZone: string,
  now: Date,
  prepByMeeting: Map<string, string>,
): TimelineItem {
  const start = new Date(view.startUtc);
  const end = new Date(view.endUtc);
  return {
    id: view.id,
    occurrenceStartUtc: view.occurrenceStartUtc,
    title: view.title,
    startUtc: view.startUtc,
    endUtc: view.endUtc,
    timeLabel: timeLabel(view, timeZone),
    durationMinutes: durationMinutes(view.startUtc, view.endUtc),
    isAllDay: view.isAllDay,
    isDevelopment: view.isDevelopment,
    location: view.location,
    meetingRecordId: view.meetingRecordId,
    status: view.status,
    isLive: start <= now && end > now,
    isPast: end <= now,
    prepLabel: view.meetingRecordId ? (prepByMeeting.get(view.meetingRecordId) ?? null) : null,
  };
}

/** Gaps between timed events inside working hours — nothing scheduled there. */
function computeFreeWindows(items: TimelineItem[], timeZone: string, now: Date): FreeWindow[] {
  const timed = items
    .filter((item) => !item.isAllDay && item.endUtc > now.toISOString())
    .sort((a, b) => a.startUtc.localeCompare(b.startUtc));
  if (timed.length < 2) return [];

  const windows: FreeWindow[] = [];
  for (let i = 0; i < timed.length - 1 && windows.length < 3; i += 1) {
    const current = timed[i]!;
    const next = timed[i + 1]!;
    const gapStart = new Date(current.endUtc);
    const gapEnd = new Date(next.startUtc);
    if (gapEnd <= gapStart) continue;
    // Clamp to working hours in the user's zone.
    const startMinutes = minutesOfDayInZone(gapStart, timeZone);
    const endMinutes = minutesOfDayInZone(gapEnd, timeZone);
    if (endMinutes <= WORKING_START_MINUTES || startMinutes >= WORKING_END_MINUTES) continue;
    const clampedStart =
      startMinutes < WORKING_START_MINUTES
        ? new Date(gapStart.getTime() + (WORKING_START_MINUTES - startMinutes) * 60_000)
        : gapStart;
    const clampedEnd =
      endMinutes > WORKING_END_MINUTES
        ? new Date(gapEnd.getTime() - (endMinutes - WORKING_END_MINUTES) * 60_000)
        : gapEnd;
    if (clampedEnd.getTime() - clampedStart.getTime() < FREE_WINDOW_MIN_MINUTES * 60_000) continue;
    windows.push({
      startUtc: clampedStart.toISOString(),
      endUtc: clampedEnd.toISOString(),
      label: `${formatInZone(clampedStart, timeZone, { hour: "numeric", minute: "2-digit" })} – ${formatInZone(
        clampedEnd,
        timeZone,
        { hour: "numeric", minute: "2-digit" },
      )} free`,
    });
  }
  return windows;
}

export async function getTodaySnapshot(user: {
  id: string;
  email: string;
  name: string;
}): Promise<TodaySnapshot> {
  const now = new Date();
  const preference = await ensureSchedulingPreference(user.id);
  const timeZone = preference.timeZone;
  const { dayStart, dayEnd } = localDayBounds(timeZone, now);

  // Due calendar reminders become notifications on authenticated activity.
  await deliverDueReminders(user.id).catch(() => undefined);

  const [priorities, inbox, occurrenceViews, conflicts, invitationRows, notificationRows, membership] =
    await Promise.all([
      getPriorities({ id: user.id, email: user.email, name: user.name, timeZone }),
      getInboxSnapshotForHome(user.id).catch(() => null),
      getUpcomingOccurrences(user.id, new Date(dayStart.getTime() - 12 * 3_600_000), 40),
      getConflicts(user.id, dayStart, dayEnd),
      prisma.eventParticipant.findMany({
        where: {
          emailAddress: user.email,
          rsvp: "pending",
          event: { deletedAt: null, status: "confirmed", startUtc: { gte: now }, ownerUserId: { not: user.id } },
        },
        include: { event: { include: { participants: true } } },
        orderBy: { event: { startUtc: "asc" } },
        take: 5,
      }),
      prisma.notification.findMany({
        where: { userId: user.id },
        orderBy: { createdAt: "desc" },
        take: 8,
      }),
      prisma.membership.findFirst({
        where: { userId: user.id },
        include: { organization: { select: { name: true } } },
      }),
    ]);
  // Pending invitations double as a lookup for event participant names below.
  const invitationByEventId = new Map(
    invitationRows.map((row) => [row.eventId, row.event.participants] as const),
  );

  const todayViews = occurrenceViews.filter((view) => new Date(view.startUtc) < dayEnd);
  const meetingIdsToday = [...new Set(todayViews.map((v) => v.meetingRecordId).filter((id): id is string => Boolean(id)))];

  // Prep badges + next-meeting detail need workspace data — fetch in one round.
  const [agendaCounts, documentCounts, openActionCounts, meetingRecords] = await Promise.all([
    meetingIdsToday.length
      ? prisma.meetingAgendaItem.groupBy({ by: ["meetingRecordId"], where: { meetingRecordId: { in: meetingIdsToday }, status: "planned" }, _count: { _all: true } })
      : Promise.resolve([]),
    meetingIdsToday.length
      ? prisma.meetingDocument.groupBy({ by: ["meetingRecordId"], where: { meetingRecordId: { in: meetingIdsToday } }, _count: { _all: true } })
      : Promise.resolve([]),
    meetingIdsToday.length
      ? prisma.meetingAction.groupBy({ by: ["meetingRecordId"], where: { meetingRecordId: { in: meetingIdsToday }, status: { in: ["proposed", "assigned", "accepted", "blocked"] } }, _count: { _all: true } })
      : Promise.resolve([]),
    meetingIdsToday.length
      ? prisma.meetingRecord.findMany({
          where: { id: { in: meetingIdsToday } },
          select: { id: true, purpose: true, meetingKind: true },
        })
      : Promise.resolve([]),
  ]);

  const agendaByMeeting = new Map(agendaCounts.map((row) => [row.meetingRecordId, row._count._all]));
  const docsByMeeting = new Map(documentCounts.map((row) => [row.meetingRecordId, row._count._all]));
  const openActionsByMeeting = new Map(openActionCounts.map((row) => [row.meetingRecordId, row._count._all]));
  const recordById = new Map(meetingRecords.map((record) => [record.id, record]));

  const prepByMeeting = new Map<string, string>();
  for (const id of meetingIdsToday) {
    const agenda = agendaByMeeting.get(id) ?? 0;
    const open = openActionsByMeeting.get(id) ?? 0;
    prepByMeeting.set(id, `${agenda} agenda item${agenda === 1 ? "" : "s"} · ${open} open action${open === 1 ? "" : "s"}`);
  }

  const timelineItems = todayViews.map((view) => toTimelineItem(view, timeZone, now, prepByMeeting));

  // Next meeting: the nearest meeting-linked occurrence that has not ended,
  // falling back to the nearest upcoming event when no meeting is linked.
  const active = occurrenceViews.filter((view) => new Date(view.endUtc) > now);
  const nextMeetingView = active.find((view) => view.meetingRecordId) ?? active[0] ?? null;

  let nextMeeting: NextMeetingCard | null = null;
  if (nextMeetingView) {
    const record = nextMeetingView.meetingRecordId ? recordById.get(nextMeetingView.meetingRecordId) : undefined;
    let participants: { name: string; role: string }[] = [];
    if (nextMeetingView.meetingRecordId) {
      const rows = await prisma.meetingParticipant.findMany({
        where: { meetingRoom: { meetingRecordId: nextMeetingView.meetingRecordId }, removedAt: null },
        select: { name: true, role: true },
        orderBy: { createdAt: "asc" },
        take: 12,
      });
      participants = rows.map((row) => ({ name: row.name, role: row.role }));
    }
    if (participants.length === 0) {
      const invited = invitationByEventId.get(nextMeetingView.id);
      if (invited) {
        participants = invited.map((p) => ({ name: p.name, role: p.role }));
      } else {
        const eventGuests = await prisma.eventParticipant.findMany({
          where: { eventId: nextMeetingView.id },
          orderBy: { id: "asc" },
          take: 12,
        });
        participants = eventGuests
          .sort((a, b) => (a.role === "organizer" ? -1 : b.role === "organizer" ? 1 : 0))
          .map((p) => ({ name: p.name, role: p.role }));
      }
    }
    const agendaPlanned = nextMeetingView.meetingRecordId ? (agendaByMeeting.get(nextMeetingView.meetingRecordId) ?? 0) : 0;
    const documents = nextMeetingView.meetingRecordId ? (docsByMeeting.get(nextMeetingView.meetingRecordId) ?? 0) : 0;
    const openActions = nextMeetingView.meetingRecordId ? (openActionsByMeeting.get(nextMeetingView.meetingRecordId) ?? 0) : 0;
    let outstandingActions: { id: string; title: string; dueAt: string | null; status: string }[] = [];
    if (nextMeetingView.meetingRecordId) {
      const rows = await prisma.meetingAction.findMany({
        where: {
          meetingRecordId: nextMeetingView.meetingRecordId,
          status: { in: ["proposed", "assigned", "accepted", "blocked"] },
        },
        orderBy: [{ dueAt: "asc" }, { createdAt: "asc" }],
        take: 3,
        select: { id: true, title: true, dueAt: true, status: true },
      });
      outstandingActions = rows.map((row) => ({
        id: row.id,
        title: row.title,
        dueAt: row.dueAt?.toISOString() ?? null,
        status: row.status,
      }));
    }
    const start = new Date(nextMeetingView.startUtc);
    const end = new Date(nextMeetingView.endUtc);
    nextMeeting = {
      meetingRecordId: nextMeetingView.meetingRecordId,
      eventId: nextMeetingView.id,
      title: nextMeetingView.title,
      purpose: record?.purpose ?? null,
      startUtc: nextMeetingView.startUtc,
      endUtc: nextMeetingView.endUtc,
      timeLabel: timeLabel(nextMeetingView, timeZone),
      durationMinutes: durationMinutes(nextMeetingView.startUtc, nextMeetingView.endUtc),
      meetingKind: record?.meetingKind ?? "other",
      isLive: start <= now && end > now,
      startsInMinutes: start > now ? Math.round((start.getTime() - now.getTime()) / 60_000) : null,
      participants,
      participantCount: participants.length,
      prep: { agendaPlanned, documents, openActions, ready: agendaPlanned > 0 || documents > 0 },
      outstandingActions,
    };
  }

  const attention = await getAttentionQueue(
    { id: user.id, email: user.email, name: user.name, timeZone },
    priorities.items,
  );

  const unreadNotifications = await prisma.notification.count({ where: { userId: user.id, readAt: null } });

  const pendingInvitations = invitationRows.map((participant) => ({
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
  }));

  const upcomingEvents = occurrenceViews
    .filter((view) => new Date(view.startUtc) >= dayEnd)
    .slice(0, 4)
    .map((view) => ({
      id: view.id,
      title: view.title,
      timeLabel: formatInZone(new Date(view.startUtc), timeZone, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
      href: view.meetingRecordId ? `/meetings/${view.meetingRecordId}` : `/calendar?event=${view.id}`,
    }));

  const firstMeetingView = todayViews[0];
  const briefingFacts: BriefingFacts = {
    meetingCount: todayViews.length,
    firstMeeting: firstMeetingView
      ? { title: firstMeetingView.title, timeLabel: timeLabel(firstMeetingView, timeZone) }
      : null,
    overdue: priorities.counts.overdue,
    dueToday: priorities.counts.today,
    unaccepted: priorities.items.filter(
      (item) => item.sourceType === "meeting-action" && (item.status === "proposed" || item.status === "assigned"),
    ).length,
    pendingApprovals: priorities.items.filter((item) => item.sourceType === "approval").length,
    unreadPriority: inbox?.priorityCount ?? 0,
    pendingInvitations: pendingInvitations.length,
    openFollowUps: inbox?.openFollowUps ?? priorities.items.filter((item) => item.sourceType === "follow-up").length,
    conflicts: conflicts.length,
  };

  const dateLabel = formatInZone(now, timeZone, { weekday: "long", month: "long", day: "numeric" });
  const localHour = localParts(now, timeZone).hour;

  return {
    generatedAt: now.toISOString(),
    timeZone,
    dateLabel: `${dateLabel}${localHour < 5 || localHour >= 22 ? " · late" : ""}`.trim(),
    workspace: { organizationName: membership?.organization.name ?? null },
    nextMeeting,
    day: {
      items: timelineItems,
      freeWindows: computeFreeWindows(timelineItems, timeZone, now),
      upcoming: upcomingEvents,
      conflicts: conflicts.map((conflict) => ({
        aTitle: conflict.a.title,
        bTitle: conflict.b.title,
        overlapLabel: formatInZone(new Date(conflict.overlapStartUtc), timeZone, {
          hour: "numeric",
          minute: "2-digit",
        }),
      })),
      pendingInvitations,
    },
    priorities: priorities.items,
    priorityCounts: priorities.counts,
    attention,
    inbox: inbox
      ? {
          unreadCount: inbox.unreadCount,
          priorityCount: inbox.priorityCount,
          openFollowUps: inbox.openFollowUps,
          suggestedFollowUps: inbox.suggestedFollowUps,
          accountsConnected: inbox.accountsConnected,
        }
      : null,
    notifications: {
      items: notificationRows.map((row) => ({
        id: row.id,
        kind: row.kind,
        title: row.title,
        body: row.body,
        href: row.href,
        readAt: row.readAt?.toISOString() ?? null,
        createdAt: row.createdAt.toISOString(),
      })),
      unreadCount: unreadNotifications,
    },
    briefingFacts,
  };
}
