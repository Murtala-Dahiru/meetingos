import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getRoomAccess, loadMeetingContext } from "@/lib/server/meetings/authorization";

/** GET /api/meetings/[id]/transcript — for the organizer and members who took part. Empty until one exists. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  const { participant, authority } = await getRoomAccess(ctx);
  if (!authority && !participant?.userId) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  const rows = ctx.room ? await prisma.meetingTranscript.findMany({ where: { meetingRoomId: ctx.room.id }, orderBy: { offsetMs: "asc" }, include: { participant: { select: { name: true } } } }) : [];
  return NextResponse.json({
    ok: true,
    transcript: rows.map((row) => ({ id: row.id, offsetMs: Number(row.offsetMs), text: row.text, participantId: row.participantId, speaker: row.participant?.name ?? null })),
  });
}
