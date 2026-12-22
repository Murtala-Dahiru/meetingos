import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { resolveRequester } from "@/lib/server/meetings/authorization";

/**
 * Meeting chat — durable storage. The live transport is the LiveKit data
 * channel (instant delivery); this endpoint persists messages and serves
 * history/replay so chat survives reconnects and joins-in-progress.
 *
 * Authorization: the sender must be an admitted participant of the meeting
 * (MeetingParticipant row) and must not be removed. Chat policy from
 * MeetingAccessPolicy is enforced (host-only chat denies guests).
 */

const bodySchema = z.object({
  body: z.string().trim().min(1).max(1000),
  /** Client-assigned monotonic sequence for ordering + dedupe. */
  seq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ip = clientIp(request);
  const { id: meetingRecordId } = await params;
  const limit = rateLimit(`meetings-chat:${ip}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited", message: "You're sending messages too fast." }, { status: 429 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, code: "invalid", message: "Message not sent — invalid payload." }, { status: 400 });
  }

  const room = await prisma.meetingRoom.findUnique({
    where: { meetingRecordId },
    include: {
      meetingRecord: { include: { accessPolicy: true } },
      participants: { where: { removedAt: null } },
    },
  });
  if (!room || room.status === "ended") {
    return NextResponse.json({ ok: false, code: "not-found", message: "This meeting chat is closed." }, { status: 404 });
  }

  const requester = await resolveRequester();
  const participant = room.participants.find(
    (p) =>
      (requester.userId && p.userId === requester.userId) ||
      (!requester.userId && requester.guestKey && p.guestKey === requester.guestKey),
  );
  if (!participant) {
    return NextResponse.json({ ok: false, code: "forbidden", message: "Join the meeting to chat." }, { status: 403 });
  }

  // Chat policy enforcement.
  const policy = room.meetingRecord.accessPolicy?.chatPolicy ?? "everyone";
  const isHostish = participant.role === "host" || participant.role === "cohost";
  if (policy === "host-only" && !isHostish) {
    return NextResponse.json({ ok: false, code: "forbidden", message: "Chat is limited to the host in this meeting." }, { status: 403 });
  }

  // Persist with the client seq for ordering; server time breaks ties.
  const message = await prisma.meetingChatMessage.create({
    data: {
      meetingRoomId: room.id,
      participantId: participant.id,
      body: parsed.data.body,
      seq: BigInt(parsed.data.seq),
    },
  });

  return NextResponse.json({
    ok: true,
    message: {
      id: message.id,
      body: message.body,
      seq: parsed.data.seq,
      createdAt: message.createdAt.toISOString(),
      participant: { id: participant.id, name: participant.name, role: participant.role },
    },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  const url = new URL(request.url);
  const afterSeq = Number(url.searchParams.get("afterSeq") ?? "-1");

  const room = await prisma.meetingRoom.findUnique({
    where: { meetingRecordId },
    include: { participants: true },
  });
  if (!room) {
    return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  }

  const requester = await resolveRequester();
  // Participants and the organizer may read chat history.
  const isParticipant = room.participants.some(
    (p) =>
      (requester.userId && p.userId === requester.userId) ||
      (!requester.userId && requester.guestKey && p.guestKey === requester.guestKey),
  );
  const record = await prisma.meetingRecord.findUnique({
    where: { id: meetingRecordId },
    select: { userId: true },
  });
  if (!isParticipant && requester.userId !== record?.userId) {
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }

  const messages = await prisma.meetingChatMessage.findMany({
    where: { meetingRoomId: room.id, seq: { gt: BigInt(Number.isFinite(afterSeq) ? afterSeq : -1) } },
    orderBy: { seq: "asc" },
    take: 200,
    include: { participant: { select: { id: true, name: true, role: true } } },
  });

  return NextResponse.json({
    ok: true,
    messages: messages.map((m) => ({
      id: m.id,
      body: m.body,
      seq: Number(m.seq),
      createdAt: m.createdAt.toISOString(),
      participant: m.participant,
    })),
  });
}
