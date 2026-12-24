import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getRoomAccess, loadMeetingContext } from "@/lib/server/meetings/authorization";
import { deleteFile, serveFile } from "@/lib/server/meetings/files";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { clientIp } from "@/lib/server/rate-limit";

/**
 * GET     playback, for the organizer and members who took part
 * DELETE  host only: removes the media file and the entry
 */

async function load(id: string) {
  const recording = await prisma.meetingRecording.findUnique({ where: { id }, include: { meetingRoom: { select: { meetingRecordId: true } } } });
  const ctx = recording && (await loadMeetingContext(recording.meetingRoom.meetingRecordId));
  return recording && ctx ? { recording, title: ctx.title, access: await getRoomAccess(ctx) } : null;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = await load((await params).id);
  if (!found || found.recording.status !== "completed") return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  const { recording, access, title } = found;
  if (!access.authority && !access.participant?.userId) {
    await meetingAudit(recording.meetingRoomId, access.requester.userId, "recording.playback", "denied", { recordingId: recording.id }, clientIp(request));
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }
  const download = new URL(request.url).searchParams.get("download") === "1";
  return serveFile(request, "recordings", recording.storagePath, {
    mimeType: recording.mimeType,
    fileName: `${title} ${recording.createdAt.toISOString().slice(0, 10)}.webm`,
    inline: !download,
  });
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const found = await load((await params).id);
  if (!found) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  const { recording, access } = found;
  const audit = (outcome: "success" | "denied") =>
    meetingAudit(recording.meetingRoomId, access.requester.userId, "recording.delete", outcome, { recordingId: recording.id }, clientIp(request));
  if (!access.isHost) {
    await audit("denied");
    return NextResponse.json({ ok: false, code: "forbidden", message: "Only the host can delete a recording." }, { status: 403 });
  }
  await prisma.meetingRecording.delete({ where: { id: recording.id } });
  await deleteFile("recordings", recording.storagePath);
  await audit("success");
  return NextResponse.json({ ok: true });
}
