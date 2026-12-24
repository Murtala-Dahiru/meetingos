import type { Prisma } from "@prisma/client";
import type { HubData, HubMeeting, HubSeries } from "@/lib/meetings/hub";
import { decodeRecurrence } from "@/lib/server/calendar/recurrence";
import { prisma } from "@/lib/server/db";
import { meetingIdsWith } from "@/lib/server/invited-to";
import { occurrenceOf, reconcileRooms } from "@/lib/server/meetings/lifecycle";
import { ROOM_PRESETS, roomPresetById } from "@/lib/server/meetings/room-presets";
import { parseJson } from "@/lib/server/meetings/workspace-dto";
import { organizedMeetingsWhere } from "@/lib/server/tenant";

/**
 * Everything a person has to do with as a meeting: what they organize in the
 * active organization, what they were invited to, and what they took part in.
 * Being in the list gives no rights; every page checks access itself.
 */

const DAY = 86_400_000;
const HOUR = 3_600_000;

export async function myMeetingsWhere(userId: string, email: string, organizationId: string): Promise<Prisma.MeetingRecordWhereInput> {
  const attended = await meetingIdsWith({ id: userId, email }, { declined: false });
  return { OR: [{ ...organizedMeetingsWhere(userId), organizationId }, { userId: { not: userId }, id: { in: attended } }] };
}

const include = {
  user: { select: { name: true } },
  room: {
    select: {
      status: true,
      participants: { where: { joinedAt: { not: null }, removedAt: null }, orderBy: { joinedAt: "asc" }, select: { userId: true, name: true, leftAt: true } },
      _count: { select: { recordings: { where: { status: "completed" } } } },
    },
  },
  calendarEvent: { include: { exceptions: true, participants: true } },
  agendaItems: { where: { status: { not: "parked" } }, orderBy: { position: "asc" }, select: { title: true } },
  decisions: { select: { status: true, visibility: true } },
  actions: { where: { status: { not: "cancelled" } }, select: { status: true, visibility: true } },
  outcome: { select: { reviewedAt: true } },
} satisfies Prisma.MeetingRecordInclude;
type Row = Prisma.MeetingRecordGetPayload<{ include: typeof include }>;

/** When this meeting is, or was: a repeating event is looked up at its next date. */
function timesOf(row: Row, now: Date): { start: Date | null; end: Date | null } {
  const event = row.calendarEvent;
  if (row.status !== "scheduled" || !event) {
    return { start: row.scheduledStartUtc, end: event ? event.endUtc : null };
  }
  const length = event.endUtc.getTime() - event.startUtc.getTime();
  if (!event.recurrenceFreq) return { start: event.startUtc, end: event.endUtc };
  const next = occurrenceOf(row, event, event.exceptions, now);
  return next ? { start: next.startUtc, end: new Date(next.startUtc.getTime() + length) } : { start: row.scheduledStartUtc, end: null };
}

export function hubState(
  row: { status: string; origin: string; live: boolean; cancelledEvent: boolean },
  end: Date | null,
  now: Date,
): HubMeeting["state"] {
  if (row.live) return "live";
  if (row.status === "cancelled" || row.cancelledEvent) return "cancelled";
  if (row.status === "completed") return "ended";
  return end && end < now ? "missed" : "upcoming";
}

function toMeeting(row: Row, { id: userId, email }: { id: string; email: string }, now: Date): HubMeeting {
  const { start, end } = timesOf(row, now);
  const event = row.calendarEvent;
  const seats = row.room?.participants ?? [];
  const live = row.room?.status === "active";
  // Without a planned end a meeting counts for an hour.
  const until = end ?? (start ? new Date(start.getTime() + HOUR) : null);
  const state = hubState({ status: row.status, origin: row.origin, live, cancelledEvent: Boolean(event?.deletedAt) || event?.status === "cancelled" }, until, now);
  const planned = parseJson<unknown>(row.agendaJson, []);
  // Only what everybody in the meeting may see is counted here.
  const open = <T extends { visibility: string }>(list: T[]) => list.filter((item) => item.visibility !== "internal");
  const actions = open(row.actions);
  const invited = row.userId === userId ? undefined : event?.participants.find((person) => person.emailAddress.toLowerCase() === email.toLowerCase());
  return {
    id: row.id,
    title: row.title,
    purpose: row.purpose === "personal-room" ? "" : row.purpose,
    kindLabel: roomPresetById(row.meetingKind).label,
    state,
    startUtc: start?.toISOString() ?? null,
    endUtc: end?.toISOString() ?? null,
    organizerName: row.user.name,
    isOrganizer: row.userId === userId,
    personal: row.origin === "personal",
    invitation: event && invited ? { eventId: event.id, answered: !["pending", "needs-action"].includes(invited.rsvp) } : null,
    recurring: Boolean(event?.recurrenceFreq || row.seriesId),
    seriesKey: row.seriesId ?? (event?.recurrenceFreq ? `event:${event.id}` : null),
    agenda: row.agendaItems.length > 0 ? row.agendaItems.map((item) => item.title) : Array.isArray(planned) ? planned.map(String) : [],
    people:
      state === "ended" || state === "live"
        ? seats.filter((seat) => seat.userId !== userId).map((seat) => ({ name: seat.name, rsvp: null, email: null }))
        : // The others, for whoever looks: an invited person sees the host first, not themselves.
          (event?.participants ?? [])
            .filter((person) => (row.userId === userId ? person.role !== "organizer" : person !== invited))
            .sort((a, b) => Number(b.role === "organizer") - Number(a.role === "organizer"))
            .map((person) => ({ name: person.role === "organizer" ? row.user.name : person.name || person.emailAddress, rsvp: person.rsvp, email: person.emailAddress })),
    inRoom: live ? seats.filter((seat) => !seat.leftAt).length : 0,
    outcomes: {
      decisions: open(row.decisions).filter((item) => item.status === "approved").length,
      actions: actions.length,
      openActions: actions.filter((item) => item.status !== "completed").length,
      recordings: row.room?._count.recordings ?? 0,
      reviewed: Boolean(row.outcome?.reviewedAt),
    },
  };
}

const WEEKDAYS: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };

function ruleText(event: NonNullable<Row["calendarEvent"]>): string {
  const rule = decodeRecurrence(event);
  if (!rule) return "";
  const unit = { daily: "day", weekly: "week", monthly: "month" }[rule.freq];
  const every = rule.interval === 1 ? `Every ${unit}` : `Every ${rule.interval} ${unit}s`;
  return rule.byDay?.length ? `${every} on ${rule.byDay.map((day) => WEEKDAYS[day]).join(", ")}` : every;
}

const time = (value: string | null) => (value ? Date.parse(value) : 0);

export async function loadHub(user: { id: string; email: string }, organizationId: string, now = new Date()): Promise<HubData> {
  const mine = await myMeetingsWhere(user.id, user.email, organizationId);
  await reconcileRooms(mine, now).catch((error) => console.error("[meetings] hub reconcile", error));

  const [current, past, personal, actions, approvals] = await Promise.all([
    prisma.meetingRecord.findMany({
      where: { AND: [mine, { status: "scheduled" }, { OR: [{ origin: { not: "personal" } }, { room: { status: "active" } }] }] },
      include,
      orderBy: { scheduledStartUtc: "desc" },
      take: 150,
    }),
    prisma.meetingRecord.findMany({
      where: { AND: [mine, { status: { not: "scheduled" } }] },
      include,
      orderBy: { scheduledStartUtc: "desc" },
      take: 100,
    }),
    prisma.meetingRecord.findFirst({
      where: { ...organizedMeetingsWhere(user.id), origin: "personal" },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
    prisma.meetingAction.findMany({
      where: { ownerId: user.id, status: { in: ["assigned", "accepted", "blocked"] }, meetingRecord: mine },
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }],
      take: 8,
      select: { id: true, title: true, dueAt: true, status: true, meetingRecordId: true, meetingRecord: { select: { title: true } } },
    }),
    prisma.meetingDecision.findMany({
      where: { status: "pending-approval", meetingRecord: { ...organizedMeetingsWhere(user.id), organizationId } },
      orderBy: { createdAt: "asc" },
      take: 8,
      select: { id: true, title: true, proposedByName: true, meetingRecordId: true, meetingRecord: { select: { title: true } } },
    }),
  ]);

  const rows = [...current, ...past];
  const meetings = rows.map((row) => toMeeting(row, user, now));
  const upcoming = meetings.filter((item) => item.state === "upcoming").sort((a, b) => time(a.startUtc) - time(b.startUtc));
  const history = meetings
    // A link opened for a quick call nobody came to is not a meeting that was missed.
    .filter((item) => ["ended", "cancelled", "missed"].includes(item.state))
    .sort((a, b) => time(b.startUtc) - time(a.startUtc));

  const series = new Map<string, HubSeries>();
  meetings.forEach((item, index) => {
    if (!item.seriesKey) return;
    const entry =
      series.get(item.seriesKey) ??
      ({ key: item.seriesKey, title: item.title, rule: "", organizerName: item.organizerName, next: null, past: [], openActions: 0 } satisfies HubSeries);
    const event = rows[index]!.calendarEvent;
    if (event?.recurrenceFreq) entry.rule = ruleText(event);
    if ((item.state === "upcoming" || item.state === "live") && item.startUtc) entry.next = { id: item.id, startUtc: item.startUtc };
    if (item.state === "ended") {
      entry.past.push({ id: item.id, startUtc: item.startUtc, decisions: item.outcomes.decisions, actions: item.outcomes.actions });
    }
    entry.openActions += item.outcomes.openActions;
    series.set(item.seriesKey, entry);
  });

  return {
    live: meetings.filter((item) => item.state === "live"),
    upcoming: upcoming.filter((item) => time(item.startUtc) < now.getTime() + 370 * DAY),
    history,
    series: [...series.values()].sort((a, b) => time(a.next?.startUtc ?? "9999-01-01") - time(b.next?.startUtc ?? "9999-01-01")),
    myActions: actions.map((item) => ({
      id: item.id,
      title: item.title,
      dueAt: item.dueAt?.toISOString() ?? null,
      status: item.status,
      meetingId: item.meetingRecordId,
      meetingTitle: item.meetingRecord.title,
    })),
    approvals: approvals.map((item) => ({
      id: item.id,
      title: item.title,
      proposedByName: item.proposedByName,
      meetingId: item.meetingRecordId,
      meetingTitle: item.meetingRecord.title,
    })),
    personalJoinPath: personal ? `/meetings/join/${personal.id}` : null,
    templates: ROOM_PRESETS.map((preset) => ({ id: preset.id, label: preset.label, topics: preset.agendaSeeds.length })),
  };
}
