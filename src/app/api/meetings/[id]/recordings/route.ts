import { NextResponse } from "next/server";
import { meetingAuthority } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

/**
 * Meeting recordings — REAL media files recorded by the host's browser
 * (MediaRecorder on a composited canvas + mixed audio) and uploaded here.
 *
 * The file is only marked "completed" after it is fully written to disk —
 * no indicator-without-process, no premature "complete".
 *
 * Authorization: upload = host/co-host only; list = admitted participants
 * + organizer; files stream through /api/recordings/[id]/file with the
 * same participant check (no public URLs).
 */

const STORAGE_DIR = join(process.cwd(), "storage", "recordings");
const MAX_BYTES = 200 * 1024 * 1024; // 200 MB

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ip = clientIp(request);
  const { id: meetingRecordId } = await params;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized", message: "Sign in." }, { status: 401 });
  }
  const limit = rateLimit(`recordings-upload:${user.id}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited", message: "Too many uploads." }, { status: 429 });
  }

  const room = await prisma.meetingRoom.findUnique({
    where: { meetingRecordId },
    include: { meetingRecord: { select: { userId: true, title: true } }, participants: true },
  });
  if (!room) {
    return NextResponse.json({ ok: false, code: "not-found", message: "Meeting not found." }, { status: 404 });
  }

  const me = room.participants.find((p) => p.userId === user.id);
  const isHost = room.meetingRecord.userId === user.id || me?.role === "cohost";
  if (!isHost) {
    await meetingAudit(room.id, user.id, "recording.upload", "denied", { reason: "not-host" }, ip);
    return NextResponse.json(
      { ok: false, code: "forbidden", message: "Only the host can save recordings of this meeting." },
      { status: 403 },
    );
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) {
    return NextResponse.json({ ok: false, code: "invalid", message: "No recording file received." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ ok: false, code: "too-large", message: "Recording exceeds the 200 MB limit." }, { status: 413 });
  }
  const durationMs = Number(form?.get("durationMs") ?? 0);
  const mimeType = String(form?.get("mimeType") ?? "video/webm");

  // Persist the row first (requested), write the file, then mark completed.
  const recording = await prisma.meetingRecording.create({
    data: {
      meetingRoomId: room.id,
      requestedByUserId: user.id,
      status: "starting",
      startedAt: new Date(Date.now() - (Number.isFinite(durationMs) ? durationMs : 0)),
      endedAt: new Date(),
      durationMs: BigInt(Math.max(0, Math.round(Number.isFinite(durationMs) ? durationMs : 0))),
      mimeType: mimeType.startsWith("video/") || mimeType.startsWith("audio/") ? mimeType : "video/webm",
    },
  });

  try {
    await mkdir(STORAGE_DIR, { recursive: true });
    const storageName = `${recording.id}-${randomUUID().slice(0, 8)}.webm`;
    const bytes = Buffer.from(await file.arrayBuffer());
    await writeFile(join(STORAGE_DIR, storageName), bytes);
    await prisma.meetingRecording.update({
      where: { id: recording.id },
      data: {
        status: "completed",
        storagePath: storageName,
        fileSizeBytes: BigInt(bytes.byteLength),
      },
    });
    await meetingAudit(room.id, user.id, "recording.saved", "success", {
      recordingId: recording.id,
      bytes: bytes.byteLength,
    }, ip);
    return NextResponse.json({
      ok: true,
      recording: {
        id: recording.id,
        durationMs: Math.round(durationMs),
        sizeBytes: bytes.byteLength,
      },
    });
  } catch (error) {
    await prisma.meetingRecording.update({
      where: { id: recording.id },
      data: { status: "failed", errorDetail: error instanceof Error ? error.message : "unknown" },
    }).catch(() => undefined);
    return NextResponse.json(
      { ok: false, code: "storage-failed", message: "The recording couldn't be stored." },
      { status: 500 },
    );
  }
}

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
    include: { meetingRecord: { select: { userId: true, organizationId: true } }, participants: true, recordings: true },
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
    recordings: room.recordings
      .filter((r) => r.status !== "failed")
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .map((r) => ({
        id: r.id,
        status: r.status,
        createdAt: r.createdAt.toISOString(),
        durationMs: r.durationMs ? Number(r.durationMs) : 0,
        sizeBytes: r.fileSizeBytes ? Number(r.fileSizeBytes) : 0,
        mimeType: r.mimeType,
      })),
  });
}
