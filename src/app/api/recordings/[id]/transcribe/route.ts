import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getRoomAccess, loadMeetingContext } from "@/lib/server/meetings/authorization";
import { openFile } from "@/lib/server/meetings/files";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { transcriptionProvider } from "@/lib/server/meetings/transcription";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/** POST /api/recordings/[id]/transcribe — host only, and only with a configured provider. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const recording = await prisma.meetingRecording.findUnique({
    where: { id: (await params).id },
    include: { meetingRoom: { select: { meetingRecordId: true } } },
  });
  const ctx = recording && (await loadMeetingContext(recording.meetingRoom.meetingRecordId));
  if (!recording || !ctx) return NextResponse.json({ ok: false, code: "not-found", message: "Recording not found." }, { status: 404 });
  const { isHost, requester } = await getRoomAccess(ctx);
  const audit = (action: string, outcome: "success" | "denied" | "failure") =>
    meetingAudit(recording.meetingRoomId, requester.userId, action, outcome, { recordingId: recording.id }, clientIp(request));
  if (!isHost) {
    await audit("transcribe", "denied");
    return NextResponse.json({ ok: false, code: "forbidden", message: "Only the host can do that." }, { status: 403 });
  }
  const provider = transcriptionProvider();
  if (!provider) {
    return NextResponse.json({ ok: false, code: "not-configured", message: "Transcription isn't set up on this server." }, { status: 501 });
  }
  if (!rateLimit(`transcribe:${requester.userId}`, 5, 10 * 60_000).allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited", message: "Try again in a few minutes." }, { status: 429 });
  }
  const file = await openFile("recordings", recording.storagePath);
  if (recording.status !== "completed" || !file) {
    return NextResponse.json({ ok: false, code: "not-ready", message: "The recording isn't ready." }, { status: 409 });
  }
  try {
    const text = (await provider.transcribe({ file: file.stream(0, file.bytes - 1), mimeType: recording.mimeType })).text.trim();
    if (!text) return NextResponse.json({ ok: false, code: "empty", message: "No speech was found in this recording." }, { status: 422 });
    const row = await prisma.meetingTranscript.create({ data: { meetingRoomId: recording.meetingRoomId, offsetMs: 0n, text, final: true } });
    await audit("transcribe", "success");
    return NextResponse.json({ ok: true, transcript: { id: row.id, text } });
  } catch (error) {
    console.error("[meetings] transcription failed", error);
    await audit("transcribe", "failure");
    return NextResponse.json({ ok: false, code: "failed", message: "Transcription failed for this recording." }, { status: 502 });
  }
}
