import { NextResponse } from "next/server";
import { meetingAuthority } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";
import { resolveRequester } from "@/lib/server/meetings/authorization";
import { isRoomLocked } from "@/lib/server/meetings/authorization";

/**
 * GET /api/meetings/[id]/state — room state poll for participants.
 *
 * Returns the caller's own admission state, room liveness, locked flag and
 * waiting-room snapshot (names only — never other users' data). Used by:
 *   - pre-join screen (meeting info),
 *   - waiting-room guests (poll for admission),
 *   - in-meeting clients (reconnect check, room-ended detection).
 */

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;

  const record = await prisma.meetingRecord.findUnique({
    where: { id: meetingRecordId },
    include: {
      room: {
        include: {
          participants: { where: { removedAt: null } },
          admissions: { where: { state: "waiting" } },
        },
      },
      accessPolicy: true,
    },
  });
  if (!record) {
    return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  }

  const requester = await resolveRequester();
  const room = record.room;

  // Caller's own admission row (guest identity or user identity).
  const myAdmission = room?.admissions.find(
    (a) =>
      (requester.userId && a.userId === requester.userId) ||
      (!requester.userId && requester.guestKey && a.guestKey === requester.guestKey),
  );
  const myParticipant = room?.participants.find(
    (p) =>
      (requester.userId && p.userId === requester.userId) ||
      (!requester.userId && requester.guestKey && p.guestKey === requester.guestKey),
  );

  const now = Date.now();
  const scheduledStartMs = record.scheduledStartUtc?.getTime() ?? null;

  return NextResponse.json({
    ok: true,
    meeting: {
      id: record.id,
      title: record.title,
      purpose: record.purpose,
      status: record.status,
      scheduledStartUtc: record.scheduledStartUtc?.toISOString() ?? null,
      isOrganizer: (await meetingAuthority(requester.userId, record)) !== null,
      requiresPasscode: Boolean(record.accessPolicy?.passcodeHash),
      waitingRoomEnabled: record.accessPolicy?.waitingRoomEnabled ?? true,
      guestsAllowed: record.accessPolicy?.guestsAllowed ?? true,
    },
    room: room
      ? {
          status: room.status,
          endedAt: room.endedAt?.toISOString() ?? null,
          expiresAt: room.expiresAt?.toISOString() ?? null,
          locked: await isRoomLocked(room.id),
          participantCount: room.participants.filter((p) => !p.leftAt).length,
          waitingCount: room.admissions.length,
        }
      : null,
    me: myParticipant
      ? {
          state: myParticipant.removedAt ? "removed" : myParticipant.leftAt ? "left" : "joined",
          role: myParticipant.role,
          name: myParticipant.name,
          muteRequestedAt: myParticipant.muteRequestedAt?.toISOString() ?? null,
        }
      : myAdmission
        ? { state: myAdmission.state, role: null, name: myAdmission.name, muteRequestedAt: null }
        : { state: "unknown", role: null, name: requester.name, muteRequestedAt: null },
    serverTimeMs: now,
    startsInMs: scheduledStartMs ? scheduledStartMs - now : null,
  });
}
