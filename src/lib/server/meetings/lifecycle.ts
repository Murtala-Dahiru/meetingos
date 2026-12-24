import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { nextOccurrenceAfter } from "@/lib/server/calendar/reminders";
import { closeProviderRoom, meetingAudit, openProviderRooms } from "./livekit";

/**
 * How a meeting ends.
 *
 *   personal room    never ends; closing it only empties it
 *   recurring        this occurrence becomes history and the next one opens
 *   everything else  the record is completed
 *
 * The media provider tells us when a room empties (webhook). Where it can't
 * reach us, `reconcileRooms` asks it instead, so nothing stays "live" forever.
 */

const roomInclude = {
  meetingRecord: {
    include: { accessPolicy: true, guestAccess: true, calendarEvent: { include: { exceptions: true, participants: true } } },
  },
} satisfies Prisma.MeetingRoomInclude;
type RoomRow = Prisma.MeetingRoomGetPayload<{ include: typeof roomInclude }>;

/** Attendance and running things stop with the session, whatever happens next. */
async function closeSession(tx: Prisma.TransactionClient, roomId: string, recordId: string, now: Date) {
  await tx.meetingParticipant.updateMany({ where: { meetingRoomId: roomId, leftAt: null }, data: { leftAt: now } });
  await tx.meetingSession.updateMany({ where: { meetingRoomId: roomId, leftAt: null }, data: { leftAt: now, state: "left" } });
  // A meeting that is opened again starts without a transcript.
  const written = await tx.meetingAuditEvent.findFirst({ where: { meetingRoomId: roomId, action: { in: ["transcript.start", "transcript.stop"] } }, orderBy: { createdAt: "desc" }, select: { action: true } });
  if (written?.action === "transcript.start") await tx.meetingAuditEvent.create({ data: { meetingRoomId: roomId, action: "transcript.stop", outcome: "success" } });
  // The recorder may still be uploading what it has.
  await tx.meetingRecording.updateMany({ where: { meetingRoomId: roomId, status: "active" }, data: { status: "processing", endedAt: now } });
  await tx.meetingWorkspace.updateMany({ where: { meetingRecordId: recordId }, data: { timerJson: "null", stageJson: "null" } });
}

async function resetRoom(room: RoomRow, now: Date) {
  await prisma.$transaction(async (tx) => {
    await closeSession(tx, room.id, room.meetingRecordId, now);
    // Being let in once is not a standing invitation; being refused is.
    await tx.meetingAdmission.deleteMany({ where: { meetingRoomId: room.id, state: { in: ["waiting", "admitted"] } } });
    await tx.meetingRoom.update({ where: { id: room.id }, data: { status: "reserved", endedAt: null } });
  });
  await meetingAudit(room.id, null, "room.unlock", "success", { reason: "session-closed" });
}

function nextOccurrence(room: RoomRow, now: Date) {
  const event = room.meetingRecord.calendarEvent;
  if (!event?.recurrenceFreq || event.deletedAt || event.status === "cancelled") return null;
  // People open the room early: ending within a quarter hour of the start
  // still ends that occurrence.
  return nextOccurrenceAfter(event, event.exceptions, new Date(now.getTime() + 15 * 60_000));
}

/**
 * The occurrence of a repeating event that a record stands for: the first one
 * that hasn't ended, but never one before its own date. A meeting that ended
 * early leaves its slot open, and that slot already belongs to history.
 */
export function occurrenceOf(
  record: { scheduledStartUtc: Date | null; occurrenceIndex: number | null },
  event: Parameters<typeof nextOccurrenceAfter>[0] & { endUtc: Date },
  exceptions: Parameters<typeof nextOccurrenceAfter>[1],
  now: Date,
) {
  const running = now.getTime() - (event.endUtc.getTime() - event.startUtc.getTime());
  const own = (record.occurrenceIndex ?? 1) > 1 && record.scheduledStartUtc ? record.scheduledStartUtc.getTime() - 1 : 0;
  return nextOccurrenceAfter(event, exceptions, new Date(Math.max(running, own)));
}

/** Completes the record and, for a repeating event, opens the next occurrence. */
async function completeMeeting(room: RoomRow, now: Date): Promise<void> {
  const record = room.meetingRecord;
  const next = nextOccurrence(room, now);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.meetingRecord.updateMany({
      where: { id: record.id, status: { not: "completed" } },
      data: { status: "completed" },
    });
    await closeSession(tx, room.id, record.id, now);
    await tx.meetingRoom.update({ where: { id: room.id }, data: { status: "ended", endedAt: now } });
    if (claimed.count === 0 || !next || !record.calendarEvent) return;

    const series = record.seriesId
      ? { id: record.seriesId }
      : await tx.meetingSeries.create({ data: { title: record.title, purpose: record.purpose, ownerId: record.userId } });
    const index = record.occurrenceIndex ?? 1;
    // The guest list belongs to the event, which moves on to the next occurrence.
    const guests = record.calendarEvent.participants.filter((person) => person.role !== "organizer");
    await tx.meetingInvitation.createMany({
      skipDuplicates: true,
      data: guests.map((person) => ({
        meetingRecordId: record.id,
        email: person.emailAddress,
        invitedByUserId: record.userId,
        status: person.rsvp === "declined" ? "declined" : person.rsvp === "accepted" ? "accepted" : "pending",
      })),
    });
    await tx.meetingRecord.update({
      where: { id: record.id },
      data: { calendarEventId: null, seriesId: series.id, occurrenceIndex: index },
    });
    const policy = record.accessPolicy;
    const following = await tx.meetingRecord.create({
      data: {
        userId: record.userId,
        organizationId: record.organizationId,
        calendarEventId: record.calendarEvent.id,
        title: record.title,
        purpose: record.purpose,
        agendaJson: record.agendaJson,
        meetingKind: record.meetingKind,
        origin: record.origin,
        source: record.source,
        scheduledStartUtc: next.startUtc,
        seriesId: series.id,
        occurrenceIndex: index + 1,
        accessPolicy: {
          create: {
            waitingRoomEnabled: policy?.waitingRoomEnabled ?? true,
            passcodeHash: policy?.passcodeHash ?? null,
            lockAtStart: policy?.lockAtStart ?? false,
            guestsAllowed: policy?.guestsAllowed ?? true,
            screenSharePolicy: policy?.screenSharePolicy ?? "everyone",
            chatPolicy: policy?.chatPolicy ?? "everyone",
          },
        },
        guestAccess: { create: { invitedOnly: record.guestAccess?.invitedOnly ?? false, idLinkOpen: record.guestAccess?.idLinkOpen ?? false } },
      },
      select: { id: true },
    });
    // The links people were sent belong to the series, so they move on with it.
    // What they gave for this occurrence doesn't: everyone comes by the link again.
    await tx.meetingLink.updateMany({ where: { meetingRecordId: record.id }, data: { meetingRecordId: following.id } });
  });
}

const loadRoom = (where: Prisma.MeetingRoomWhereUniqueInput) => prisma.meetingRoom.findUnique({ where, include: roomInclude });

/** The host ends the meeting for everyone. */
export async function endMeeting(meetingRoomId: string, now = new Date()): Promise<void> {
  const room = await loadRoom({ id: meetingRoomId });
  if (!room) return;
  // Records first: if the provider is slow, nobody can join the ending room.
  if (room.meetingRecord.origin === "personal") await resetRoom(room, now);
  else await completeMeeting(room, now);
  await closeProviderRoom(room.providerRoomId);
}

/** The meeting of this event was cancelled: people who opened its room early are disconnected. */
export async function closeCancelledRoom(calendarEventId: string, now = new Date()): Promise<void> {
  const room = await prisma.meetingRoom.findFirst({ where: { meetingRecord: { calendarEventId, status: "cancelled" }, status: "active" }, select: { id: true, providerRoomId: true, meetingRecordId: true } });
  if (!room) return;
  await prisma.$transaction(async (tx) => {
    await closeSession(tx, room.id, room.meetingRecordId, now);
    await tx.meetingRoom.update({ where: { id: room.id }, data: { status: "ended", endedAt: now } });
  });
  await closeProviderRoom(room.providerRoomId);
}

/** Everyone is gone and the provider closed the room. */
export async function roomClosed(providerRoomId: string, now = new Date()): Promise<void> {
  const room = await loadRoom({ providerRoomId });
  if (!room || room.status !== "active") return;
  const record = room.meetingRecord;
  if (record.origin === "personal") return resetRoom(room, now);
  if (record.origin === "instant") return completeMeeting(room, now);
  const event = record.calendarEvent;
  const lengthMs = event ? event.endUtc.getTime() - event.startUtc.getTime() : 60 * 60_000;
  const start = event?.recurrenceFreq
    ? occurrenceOf(record, event, event.exceptions, now)?.startUtc
    : (event?.startUtc ?? record.scheduledStartUtc);
  const over = event?.recurrenceFreq
    ? !start || start.getTime() > now.getTime() + 15 * 60_000
    : !start || start.getTime() + lengthMs <= now.getTime();
  // Before its scheduled end an empty room is a pause: the link keeps working.
  await (over ? completeMeeting(room, now) : resetRoom(room, now));
}

/**
 * The media server has them connected. A late goodbye from a page they
 * reloaded, or a dropped connection that came back, may say otherwise.
 */
export async function participantConnected(participantId: string): Promise<void> {
  const back = await prisma.meetingParticipant.updateMany({
    where: { id: participantId, leftAt: { not: null }, removedAt: null, meetingRoom: { status: "active" } },
    data: { leftAt: null },
  });
  if (back.count === 0) return;
  const last = await prisma.meetingSession.findFirst({ where: { participantId }, orderBy: { joinedAt: "desc" }, select: { id: true } });
  if (last) await prisma.meetingSession.update({ where: { id: last.id }, data: { leftAt: null, state: "connected" } });
}

/** A person's connection is gone for good (left, removed or timed out). */
export async function participantLeft(participantId: string, now = new Date()): Promise<void> {
  const left = await prisma.meetingParticipant.updateMany({ where: { id: participantId, leftAt: null }, data: { leftAt: now } });
  await prisma.meetingSession.updateMany({ where: { participantId, leftAt: null }, data: { leftAt: now, state: "left" } });
  if (left.count === 0) return;
  const seat = await prisma.meetingParticipant.findUnique({ where: { id: participantId }, select: { userId: true, meetingRoomId: true } });
  if (seat?.userId) {
    await prisma.meetingRecording.updateMany({
      where: { meetingRoomId: seat.meetingRoomId, requestedByUserId: seat.userId, status: "active" },
      data: { status: "processing", endedAt: now },
    });
  }
}

/** Corrects rooms marked live that the provider no longer has open. */
export async function reconcileRooms(where: Prisma.MeetingRecordWhereInput, now = new Date()): Promise<void> {
  const rooms = await prisma.meetingRoom.findMany({
    where: { status: "active", updatedAt: { lt: new Date(now.getTime() - 60_000) }, meetingRecord: where },
    select: { providerRoomId: true },
    take: 20,
  });
  const names = rooms.map((room) => room.providerRoomId);
  const open = await openProviderRooms(names);
  if (!open) return;
  for (const name of names.filter((item) => !open.has(item))) {
    await roomClosed(name, now).catch((error) => console.error("[meetings] reconcile", error));
  }
}

/** The organizer opens a finished meeting again. */
export async function reopenMeeting(meetingRoomId: string): Promise<boolean> {
  const room = await loadRoom({ id: meetingRoomId });
  if (!room || room.meetingRecord.status !== "completed") return false;
  await prisma.$transaction([
    prisma.meetingRecord.update({ where: { id: room.meetingRecordId }, data: { status: "scheduled" } }),
    prisma.meetingRoom.update({ where: { id: room.id }, data: { status: "reserved", endedAt: null } }),
  ]);
  return true;
}

/** Where an old link of a repeating meeting should lead today. */
export async function currentOccurrenceId(record: { id: string; status: string; seriesId: string | null }): Promise<string> {
  if (record.status !== "completed" || !record.seriesId) return record.id;
  const next = await prisma.meetingRecord.findFirst({
    where: { seriesId: record.seriesId, status: "scheduled", calendarEventId: { not: null } },
    orderBy: { scheduledStartUtc: "asc" },
    select: { id: true },
  });
  return next?.id ?? record.id;
}
