import { NextResponse } from "next/server";
import { meetingAuthority } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";

/**
 * GET /api/meetings/[id]/transcript — transcript access for admitted
 * participants and the organizer. Empty list until a host transcribes a
 * recording; never fabricated.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  }

  const room = await prisma.meetingRoom.findUnique({
    where: { meetingRecordId },
    include: {
      meetingRecord: { select: { userId: true, organizationId: true } },
      participants: true,
      transcripts: { orderBy: { offsetMs: "asc" } },
    },
  });
  if (!room) {
    return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  }
  const isParticipant = room.participants.some((p) => p.userId === user.id);
  const isOrganizer = (await meetingAuthority(user.id, room.meetingRecord)) !== null;
  if (!isParticipant && !isOrganizer) {
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }

  return NextResponse.json({
    ok: true,
    transcript: room.transcripts.map((t) => ({
      id: t.id,
      offsetMs: Number(t.offsetMs),
      text: t.text,
      participantId: t.participantId,
    })),
  });
}
