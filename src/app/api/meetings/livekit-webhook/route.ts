import { NextResponse } from "next/server";
import { callRoomClosed, callSeatConnected, callSeatLeft, seatIdOf } from "@/lib/server/communicate/calls";
import { participantConnected, participantLeft, roomClosed } from "@/lib/server/meetings/lifecycle";
import { currentConnection, participantIdOf, receiveWebhook, removeProviderParticipant } from "@/lib/server/meetings/livekit";
import { prisma } from "@/lib/server/db";

/** Has a seat in this room, wasn't removed, and the meeting still runs. */
async function mayBeConnected(participantId: string, providerRoomId: string): Promise<boolean> {
  const seat = await prisma.meetingParticipant.findUnique({ where: { id: participantId }, select: { removedAt: true, meetingRoom: { select: { providerRoomId: true, status: true } } } });
  return seat !== null && seat.removedAt === null && seat.meetingRoom.providerRoomId === providerRoomId && seat.meetingRoom.status === "active";
}

/**
 * POST /api/meetings/livekit-webhook — the media server reports who is
 * connected, who left and which rooms closed. Set this address in LiveKit's webhook configuration.
 * Every call is verified against the API secret, body included.
 */
export async function POST(request: Request) {
  const event = await receiveWebhook(await request.text(), request.headers.get("authorization"));
  if (!event) return NextResponse.json({ ok: false }, { status: 401 });

  // Calls from Communicate have rooms of their own.
  if (event.room?.name.startsWith("call_")) {
    const seatId = event.participant ? seatIdOf(event.participant.identity) : null;
    if (event.event === "room_finished") await callRoomClosed(event.room.name);
    if (event.event === "participant_joined" && seatId) await callSeatConnected(seatId);
    if (event.event === "participant_left" && seatId && event.participant) {
      // Not if they are already back on a new connection.
      const connection = await currentConnection(event.room.name, event.participant.identity);
      if (!connection || connection === event.participant.sid) await callSeatLeft(seatId);
    }
    return NextResponse.json({ ok: true });
  }

  const participantId = event.participant ? participantIdOf(event.participant.identity) : null;
  if (event.event === "room_finished" && event.room) await roomClosed(event.room.name);
  if (event.event === "participant_joined" && participantId && event.room) {
    // A media token outlives being removed by some minutes. It must not lead back in.
    if (await mayBeConnected(participantId, event.room.name)) await participantConnected(participantId);
    else await removeProviderParticipant(event.room.name, event.participant!.identity).catch(() => undefined);
  }
  if (event.event === "participant_left" && participantId && event.participant && event.room) {
    // A reload joins again before the old connection is reported gone.
    const connectedAt = new Date(Number(event.participant.joinedAt) * 1000);
    const newer = await prisma.meetingSession.findFirst({
      where: {
        participantId,
        leftAt: null,
        joinedAt: { gt: new Date(connectedAt.getTime() + 3000) },
        meetingRoom: { providerRoomId: event.room.name },
      },
      select: { id: true },
    });
    // Or came back by itself on a new connection, without asking us.
    const connection = newer ? null : await currentConnection(event.room.name, event.participant.identity);
    if (!newer && (!connection || connection === event.participant.sid)) await participantLeft(participantId);
  }
  return NextResponse.json({ ok: true });
}
