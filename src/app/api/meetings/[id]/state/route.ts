import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { belongsTo, getRoomAccess, isRoomLocked, isTranscribed, loadMeetingContext, meetingFor, rowsOf } from "@/lib/server/meetings/authorization";
import { participantLeft } from "@/lib/server/meetings/lifecycle";
import { currentConnection, identityOf } from "@/lib/server/meetings/livekit";

/**
 * GET /api/meetings/[id]/state — what the join screen, the waiting room and a
 * reconnecting client need: whether the meeting runs, and where the caller
 * stands. Never says anything about other people.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = await meetingFor((await params).id);
  if (!found) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  const { ctx, access } = found;
  const { requester, participant } = access;
  const room = ctx.room;
  const known = Boolean(room && (requester.userId || requester.guestKey));
  const [admission, locked, recording, transcript] = await Promise.all([
    known
      ? prisma.meetingAdmission.findFirst({ where: { meetingRoomId: room!.id, ...rowsOf(requester) }, orderBy: { updatedAt: "desc" } })
      : null,
    room ? isRoomLocked(room.id) : false,
    room && participant ? prisma.meetingRecording.findFirst({ where: { meetingRoomId: room.id, status: "active" }, select: { id: true } }) : null,
    room && participant ? isTranscribed(room.id) : false,
  ]);
  // Asking is what keeps someone in the queue: a closed tab drops out of it.
  if (admission?.state === "waiting") {
    await prisma.meetingAdmission.update({ where: { id: admission.id }, data: { requestedAt: admission.requestedAt } });
  }
  // Whoever has nothing to do with this meeting learns nothing about it, not even that it exists.
  if (!participant && !admission && !access.authority && !(requester.user && (await belongsTo(ctx, requester.user)))) {
    return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  }
  const refused = admission && ["denied", "removed"].includes(admission.state) ? admission.state : null;
  return NextResponse.json({
    ok: true,
    meeting: { id: ctx.id, status: ctx.status },
    room: room ? { status: room.status, locked } : null,
    me: {
      state: refused ?? (participant && !participant.leftAt ? "joined" : (admission?.state ?? (participant ? "left" : "unknown"))),
      role: participant?.role ?? null,
    },
    recording: recording !== null,
    transcript,
  });
}

/** POST — the caller's page is closing. The body names the connection that ends. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx) return NextResponse.json({ ok: false }, { status: 404 });
  const { requester, participant } = await getRoomAccess(ctx);
  if (participant && ctx.room) {
    // Beacons can arrive after the same person has joined again.
    const ending = (await request.text().catch(() => "")).slice(0, 100);
    const connection = ending ? await currentConnection(ctx.room.providerRoomId, identityOf(participant.id)) : null;
    if (!connection || connection === ending) await participantLeft(participant.id);
  } else if (ctx.room && (requester.userId || requester.guestKey)) {
    // Gave up waiting.
    await prisma.meetingAdmission.deleteMany({ where: { meetingRoomId: ctx.room.id, ...rowsOf(requester), state: "waiting" } });
  }
  return NextResponse.json({ ok: true });
}
