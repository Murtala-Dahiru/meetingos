import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { clientIp } from "@/lib/server/rate-limit";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { readFile, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

/**
 * POST /api/recordings/[id]/transcribe — post-meeting transcription.
 *
 * Pipeline (all real, all server-side):
 *   webm recording → ffmpeg → 16 kHz mono WAV → z-ai ASR → MeetingTranscript.
 *
 * Consent model: transcription runs only on an existing, announced recording
 * (the recording indicator ran during the meeting) and only the host can
 * request it. The ASR returns plain text — no speaker attribution and no
 * per-utterance timestamps are claimed; the UI labels it accordingly.
 */

const STORAGE_DIR = join(process.cwd(), "storage", "recordings");
const run = promisify(execFile);

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized", message: "Sign in." }, { status: 401 });
  }

  const recording = await prisma.meetingRecording.findUnique({
    where: { id },
    include: {
      meetingRoom: {
        include: { meetingRecord: { select: { userId: true } }, participants: true },
      },
    },
  });
  if (!recording || recording.status !== "completed" || !recording.storagePath) {
    return NextResponse.json(
      { ok: false, code: "not-found", message: "Recording not available." },
      { status: 404 },
    );
  }

  const room = recording.meetingRoom;
  const me = room.participants.find((p) => p.userId === user.id);
  const isHost = room.meetingRecord.userId === user.id || me?.role === "cohost";
  if (!isHost) {
    await meetingAudit(room.id, user.id, "transcribe", "denied", { recordingId: id }, clientIp(_request));
    return NextResponse.json(
      { ok: false, code: "forbidden", message: "Only the host can transcribe this meeting." },
      { status: 403 },
    );
  }

  // Idempotent: an existing final transcript is returned as-is.
  const existing = await prisma.meetingTranscript.findFirst({
    where: { meetingRoomId: room.id, final: true },
    orderBy: { offsetMs: "desc" },
  });
  if (existing) {
    return NextResponse.json({ ok: true, transcript: { id: existing.id, text: existing.text }, cached: true });
  }

  const workId = `${id}-${randomUUID().slice(0, 8)}`;
  const wavPath = join("/tmp", `mtgos-${workId}.wav`);
  const jsonPath = join("/tmp", `mtgos-${workId}.json`);
  try {
    const srcPath = join(STORAGE_DIR, recording.storagePath);
    if (!srcPath.startsWith(STORAGE_DIR)) {
      return NextResponse.json({ ok: false, code: "invalid" }, { status: 400 });
    }
    await stat(srcPath); // throws if missing

    // 1) Extract mono 16 kHz WAV (best for ASR). Video-only recordings
    //    (no audio track) are reported honestly instead of failing hard.
    try {
      await run("ffmpeg", ["-y", "-i", srcPath, "-ac", "1", "-ar", "16000", wavPath], { timeout: 120_000 });
    } catch {
      return NextResponse.json(
        { ok: false, code: "no-audio", message: "This recording has no audio track to transcribe." },
        { status: 422 },
      );
    }

    // 2) Transcribe through the z-ai CLI (SDK backend).
    await run("z-ai", ["asr", "--file", wavPath, "--output", jsonPath], { timeout: 300_000 });
    const raw = JSON.parse(await readFile(jsonPath, "utf8")) as { text?: string };
    const text = (raw.text ?? "").trim();
    if (!text) {
      return NextResponse.json(
        { ok: false, code: "empty", message: "No speech was detected in this recording." },
        { status: 422 },
      );
    }

    // 3) Persist as one non-attributed final segment (offset 0).
    const row = await prisma.meetingTranscript.create({
      data: {
        meetingRoomId: room.id,
        participantId: null,
        offsetMs: 0n,
        text: text.slice(0, 100_000),
        final: true,
      },
    });
    await meetingAudit(room.id, user.id, "transcribe.saved", "success", { recordingId: id, chars: text.length }, clientIp(_request));
    return NextResponse.json({ ok: true, transcript: { id: row.id, text } });
  } catch (error) {
    console.error("transcription failed", error);
    return NextResponse.json(
      { ok: false, code: "transcribe-failed", message: "Transcription failed for this recording." },
      { status: 500 },
    );
  } finally {
    await unlink(wavPath).catch(() => undefined);
    await unlink(jsonPath).catch(() => undefined);
  }
}
