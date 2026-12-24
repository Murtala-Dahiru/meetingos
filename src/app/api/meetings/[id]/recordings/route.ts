import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { getRoomAccess, loadMeetingContext } from "@/lib/server/meetings/authorization";
import { saveFile } from "@/lib/server/meetings/files";
import { meetingAudit, sendSignal } from "@/lib/server/meetings/livekit";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * Recordings are made in the host's browser and uploaded here.
 *
 *   start    the server records that a recording runs and tells the room;
 *            only then may the browser begin
 *   stop     the indicator goes off; the file is still on its way
 *   upload   the file is stored and only now is there a recording
 *   discard  nothing usable came out of it
 */

const MAX_BYTES = 500 * 1024 * 1024;
const MAX_DURATION_MS = 12 * 3600_000;
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("start") }),
  z.object({ action: z.literal("stop"), recordingId: z.string().min(1).max(64) }),
  z.object({ action: z.literal("discard"), recordingId: z.string().min(1).max(64), reason: z.string().max(200).default("") }),
]);

const fail = (code: string, message: string, status: number) => NextResponse.json({ ok: false, code, message }, { status });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = clientIp(request);
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx?.room) return fail("not-found", "Meeting not found.", 404);
  const { room } = ctx;
  const access = await getRoomAccess(ctx);
  const userId = access.requester.userId;
  if (!userId || !access.isHost) {
    await meetingAudit(room.id, userId, "recording.change", "denied", { reason: "not-host" }, ip);
    return fail("forbidden", "Only the host can record this meeting.", 403);
  }
  if (!rateLimit(`recordings:${userId}`, 20, 60_000).allowed) return fail("rate-limited", "Too many requests.", 429);
  const by = access.participant?.name ?? access.requester.name;
  const own = (id: string) => ({ id, meetingRoomId: room.id, requestedByUserId: userId, status: { in: ["active", "processing"] } });

  if (request.headers.get("content-type")?.includes("application/json")) {
    const parsed = actionSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return fail("invalid", "Invalid action.", 400);
    const input = parsed.data;
    if (input.action === "start") {
      if (!(await getOrgPolicy(ctx.organizationId)).allowRecording) {
        await meetingAudit(room.id, userId, "recording.start", "denied", { reason: "organization" }, ip);
        return fail("organization", "Your organization doesn't allow recording.", 403);
      }
      if (room.status !== "active" || !access.participant || access.participant.leftAt) return fail("not-live", "Join the meeting first.", 409);
      const recording = await prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"recording:" + room.id}))`;
        const running = await tx.meetingRecording.findFirst({ where: { meetingRoomId: room.id, status: "active" }, select: { id: true } });
        if (running) return null;
        return tx.meetingRecording.create({
          data: { meetingRoomId: room.id, requestedByUserId: userId, status: "active", startedAt: new Date(), mimeType: "video/webm" },
          select: { id: true },
        });
      });
      if (!recording) return fail("already", "This meeting is already being recorded.", 409);
      await sendSignal(room.providerRoomId, { kind: "recording", active: true, by });
      await meetingAudit(room.id, userId, "recording.start", "success", { recordingId: recording.id }, ip);
      return NextResponse.json({ ok: true, recordingId: recording.id });
    }
    const next =
      input.action === "stop" ? { status: "processing", endedAt: new Date() } : { status: "failed", endedAt: new Date(), errorDetail: input.reason };
    const changed = await prisma.meetingRecording.updateMany({ where: own(input.recordingId), data: next });
    if (changed.count > 0) await sendSignal(room.providerRoomId, { kind: "recording", active: false, by });
    await meetingAudit(room.id, userId, `recording.${input.action}`, "success", { recordingId: input.recordingId }, ip);
    return NextResponse.json({ ok: true });
  }

  if (Number(request.headers.get("content-length") ?? 0) > MAX_BYTES + 1_000_000) {
    return fail("too-large", "The recording is larger than 500 MB.", 413);
  }
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const recording = await prisma.meetingRecording.findFirst({ where: own(String(form?.get("recordingId") ?? "")) });
  if (!recording) return fail("not-found", "That recording isn't open.", 404);
  if (!(file instanceof File) || file.size === 0) return fail("invalid", "No recording was received.", 400);
  if (file.size > MAX_BYTES) return fail("too-large", "The recording is larger than 500 MB.", 413);
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  // WebM (Matroska) is what the recorder produces; anything else isn't a recording.
  if (![0x1a, 0x45, 0xdf, 0xa3].every((byte, index) => head[index] === byte)) return fail("invalid", "That file isn't a recording.", 400);
  const claimed = Number(form?.get("durationMs"));
  const durationMs = Number.isFinite(claimed) ? Math.min(Math.max(0, Math.round(claimed)), MAX_DURATION_MS) : 0;
  try {
    const stored = await saveFile("recordings", file, "webm");
    await prisma.meetingRecording.update({
      where: { id: recording.id },
      data: {
        status: "completed",
        storagePath: stored.name,
        fileSizeBytes: BigInt(stored.bytes),
        durationMs: BigInt(durationMs),
        endedAt: recording.endedAt ?? new Date(),
        mimeType: "video/webm",
      },
    });
    await meetingAudit(room.id, userId, "recording.saved", "success", { recordingId: recording.id, bytes: stored.bytes }, ip);
    return NextResponse.json({ ok: true, recording: { id: recording.id, durationMs, sizeBytes: stored.bytes } });
  } catch (error) {
    console.error("[meetings] recording could not be stored", error);
    // Stays open, so the browser can try the upload again.
    return fail("storage-failed", "The recording couldn't be stored. Try again.", 500);
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  const { participant, authority } = await getRoomAccess(ctx);
  // Members who took part; guests have no lasting access to recordings.
  if (!authority && !participant?.userId) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  const rows = ctx.room
    ? await prisma.meetingRecording.findMany({ where: { meetingRoomId: ctx.room.id, status: { not: "failed" } }, orderBy: { createdAt: "desc" } })
    : [];
  return NextResponse.json({
    ok: true,
    recordings: rows.map((row) => ({
      id: row.id,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      durationMs: Number(row.durationMs ?? 0),
      sizeBytes: Number(row.fileSizeBytes ?? 0),
      mimeType: row.mimeType,
    })),
  });
}
