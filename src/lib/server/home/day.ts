import type { DayPart, HomeEvent, NextMeeting, Rsvp } from "@/lib/home/model";
import { attends, remains } from "@/lib/home/model";
import { later } from "@/lib/server/communicate/events";
import { prisma } from "@/lib/server/db";
import { reconcileRooms } from "@/lib/server/meetings/lifecycle";
import { type HomeContext, keyOf, readableActions } from "./context";

/** The user's day in their own time zone, and the meeting that comes next. */

const OPEN = ["proposed", "assigned", "accepted", "blocked"];

export async function loadDay(context: HomeContext): Promise<DayPart> {
  const { now } = context;
  const [day, events, next, rooms] = await Promise.all([context.day(), context.events(), context.next(), openRooms(context)]);
  // A room its provider closed without telling us is corrected for the next look.
  if (rooms.length > 0) later(() => context.meetingsWhere().then((visible) => reconcileRooms(visible, now)));

  const start = day.start.toISOString();
  const end = day.end.toISOString();
  const isToday = (event: HomeEvent) => (event.days ? event.days.from <= day.key && event.days.to > day.key : event.startUtc < end && event.endUtc > start);
  const isLater = (event: HomeEvent) => (event.days ? event.days.from > day.key : event.startUtc >= end);
  const today = events.filter((event) => isToday(event) && attends(event));
  const inRoom = new Map(rooms.map((room) => [room.id, room.inRoom]));
  return {
    dayStartUtc: start,
    dayEndUtc: end,
    events: today,
    next: next ? await describe(context, next, inRoom.get(next.meetingRecordId ?? "") ?? 0) : null,
    then: next ? (today.find((event) => event.key !== next.key && event.startUtc >= next.startUtc && !event.tentative && remains(event, now.getTime())) ?? null) : null,
    upcoming: events.filter((event) => isLater(event) && event.key !== next?.key && attends(event)).slice(0, 4),
    live: rooms.filter((room) => room.id !== next?.meetingRecordId),
  };
}

/** Meetings with people in them that the viewer may join. */
async function openRooms({ meetingsWhere }: HomeContext) {
  const rooms = await prisma.meetingRoom.findMany({
    where: { status: "active", meetingRecord: await meetingsWhere(), participants: { some: { joinedAt: { not: null }, leftAt: null, removedAt: null } } },
    select: {
      meetingRecord: { select: { id: true, title: true } },
      _count: { select: { participants: { where: { joinedAt: { not: null }, leftAt: null, removedAt: null } } } },
    },
    orderBy: { updatedAt: "desc" },
    take: 5,
  });
  return rooms.map((room) => ({ id: room.meetingRecord.id, title: room.meetingRecord.title, inRoom: room._count.participants }));
}

async function describe(context: HomeContext, event: HomeEvent, inRoom: number): Promise<NextMeeting> {
  const { viewer } = context;
  const id = event.meetingRecordId;
  const [views, record, documents, actions, open] = await Promise.all([
    context.views(),
    id ? prisma.meetingRecord.findUnique({ where: { id }, select: { purpose: true } }) : null,
    // Files for hosts only are not announced to the others.
    id ? prisma.meetingDocument.count({ where: { meetingRecordId: id, ...(event.isOwner ? {} : { accessLevel: { not: "hosts" } }) } }) : 0,
    id ? prisma.meetingAction.findMany({ where: { meetingRecordId: id, status: { in: OPEN }, AND: [readableActions(viewer.id)] }, select: { id: true, title: true }, orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "asc" }], take: 3 }) : [],
    id ? prisma.meetingAction.count({ where: { meetingRecordId: id, status: { in: OPEN }, AND: [readableActions(viewer.id)] } }) : 0,
  ]);
  const view = views.find((item) => keyOf(item) === event.key);
  return {
    ...event,
    purpose: record && record.purpose !== "personal-room" ? record.purpose : "",
    location: view?.location ?? "",
    people: (view?.participants ?? [])
      .filter((person) => person.emailAddress.toLowerCase() !== viewer.email)
      .map((person) => ({ name: person.name || person.emailAddress, email: person.emailAddress, rsvp: person.rsvp as Rsvp, isOrganizer: person.role === "organizer" }))
      .sort((a, b) => Number(b.isOrganizer) - Number(a.isOrganizer) || Number(a.rsvp === "declined") - Number(b.rsvp === "declined"))
      .slice(0, 12),
    agenda: view?.agenda ?? [],
    documents,
    openActions: actions,
    openActionCount: open,
    inRoom,
    canPrepare: event.isOwner,
  };
}
