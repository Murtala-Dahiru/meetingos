import { NextResponse } from "next/server";
import { meetingAuthority } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { clientIp } from "@/lib/server/rate-limit";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { readFile, unlink, stat } from "node:fs/promises";
import { join } from "node:path";

/**
 * GET  /api/recordings/[id]/file — authorized playback: only an admitted
 * participant of the recording's meeting (or the organizer) may stream it.
 * There is no public URL and no unsigned link.
 *
 * DELETE /api/recordings/[id]/file — host-only deletion (retention): removes
 * the stored media file and drops the row from the list.
 */

const STORAGE_DIR = join(process.cwd(), "storage", "recordings");

async function loadRecording(id: string) {
  return prisma.meetingRecording.findUnique({
    where: { id },
    include: {
      meetingRoom: {
        include: {
          meetingRecord: { select: { userId: true, organizationId: true, title: true } },
          participants: true,
        },
      },
    },
  });
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  }
  const recording = await loadRecording(id);
  if (!recording || !recording.storagePath) {
    return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  }
  const room = recording.meetingRoom;
  const isParticipant = room.participants.some((p) => p.userId === user.id);
  const isOrganizer = (await meetingAuthority(user.id, room.meetingRecord)) !== null;
  if (!isParticipant && !isOrganizer) {
    await meetingAudit(room.id, user.id, "recording.playback", "denied", { recordingId: id }, clientIp(_request));
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }

  try {
    const filePath = join(STORAGE_DIR, recording.storagePath);
    // Defend against path traversal: storagePath is server-generated, but
    // never trust stored values blindly.
    if (!filePath.startsWith(STORAGE_DIR)) {
      return NextResponse.json({ ok: false, code: "invalid" }, { status: 400 });
    }
    const info = await stat(filePath);
    const bytes = await readFile(filePath);
    return new NextResponse(new Uint8Array(bytes), {
      headers: {
        "Content-Type": recording.mimeType,
        "Content-Length": String(info.size),
        "Cache-Control": "private, no-store",
        "Content-Disposition": `inline; filename="meetingos-recording-${id}.webm"`,
      },
    });
  } catch {
    return NextResponse.json({ ok: false, code: "not-found", message: "Recording file missing." }, { status: 404 });
  }
}

export async function DELETE(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  }
  const recording = await loadRecording(id);
  if (!recording) {
    return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  }
  const room = recording.meetingRoom;
  const me = room.participants.find((p) => p.userId === user.id);
  const isHost = (await meetingAuthority(user.id, room.meetingRecord)) !== null || me?.role === "cohost";
  if (!isHost) {
    await meetingAudit(room.id, user.id, "recording.delete", "denied", { recordingId: id }, clientIp(_request));
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }

  if (recording.storagePath) {
    const filePath = join(STORAGE_DIR, recording.storagePath);
    if (filePath.startsWith(STORAGE_DIR)) {
      await unlink(filePath).catch(() => undefined);
    }
  }
  await prisma.meetingRecording.delete({ where: { id } }).catch(async () => {
    // Row already gone — nothing else to do.
  });
  await meetingAudit(room.id, user.id, "recording.deleted", "success", { recordingId: id }, clientIp(_request));
  return NextResponse.json({ ok: true });
}
