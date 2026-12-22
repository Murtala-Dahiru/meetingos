import { NextResponse } from "next/server";
import { meetingAuthority } from "@/lib/server/tenant";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { isRoomLocked } from "@/lib/server/meetings/authorization";
import {
  closeProviderRoom,
  meetingAudit,
  removeProviderParticipant,
} from "@/lib/server/meetings/livekit";

/**
 * POST /api/meetings/[id]/host — host/co-host meeting actions.
 *
 * EVERY action re-verifies server-side that the caller is the host or a
 * co-host of THIS meeting (from MeetingParticipant.role in the database) —
 * never from anything the browser sends. Guests and plain participants get
 * 403 + an audit "denied" row, even if they craft the request by hand.
 *
 * Actions: admit, admit-all, deny, remove, mute-request, lock, unlock,
 * end, promote (co-host), demote.
 */

const bodySchema = z.object({
  action: z.enum([
    "admit",
    "admit-all",
    "deny",
    "remove",
    "mute-request",
    "lock",
    "unlock",
    "end",
    "promote",
    "demote",
  ]),
  admissionId: z.string().max(64).optional(),
  participantId: z.string().max(64).optional(),
});

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const ip = clientIp(request);
  const limit = rateLimit(`meetings-host:${ip}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited", message: "Slow down." }, { status: 429 });
  }

  const { id: meetingRecordId } = await params;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized", message: "Sign in." }, { status: 401 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, code: "invalid", message: "Invalid action." }, { status: 400 });
  }
  const { action } = parsed.data;

  // Load room + caller's participant row (role from DB only).
  const room = await prisma.meetingRoom.findUnique({
    where: { meetingRecordId },
    include: {
      meetingRecord: { select: { userId: true, organizationId: true, title: true, status: true } },
      participants: true,
      admissions: true,
    },
  });
  if (!room) {
    return NextResponse.json({ ok: false, code: "not-found", message: "Meeting not found." }, { status: 404 });
  }

  const me = room.participants.find((p) => p.userId === user.id);
  const isOrganizer = (await meetingAuthority(user.id, room.meetingRecord)) !== null;
  const isCoHost = me?.role === "cohost";
  if (!isOrganizer && !isCoHost) {
    await meetingAudit(room.id, user.id, `host.${action}`, "denied", { reason: "not-host" }, ip);
    return NextResponse.json(
      { ok: false, code: "forbidden", message: "Only the host can do that." },
      { status: 403 },
    );
  }

  try {
    switch (action) {
      case "admit": {
        const admission = room.admissions.find((a) => a.id === parsed.data.admissionId && a.state === "waiting");
        if (!admission) {
          return NextResponse.json({ ok: false, code: "invalid", message: "No such waiting request." }, { status: 404 });
        }
        await prisma.meetingAdmission.update({
          where: { id: admission.id },
          data: { state: "admitted", admittedAt: new Date() },
        });
        await meetingAudit(room.id, user.id, "host.admit", "success", {
          admissionId: admission.id,
          name: admission.name,
        }, ip);
        return NextResponse.json({ ok: true });
      }
      case "admit-all": {
        const result = await prisma.meetingAdmission.updateMany({
          where: { meetingRoomId: room.id, state: "waiting" },
          data: { state: "admitted", admittedAt: new Date() },
        });
        await meetingAudit(room.id, user.id, "host.admit-all", "success", { count: result.count }, ip);
        return NextResponse.json({ ok: true, count: result.count });
      }
      case "deny": {
        const admission = room.admissions.find((a) => a.id === parsed.data.admissionId && a.state === "waiting");
        if (!admission) {
          return NextResponse.json({ ok: false, code: "invalid", message: "No such waiting request." }, { status: 404 });
        }
        await prisma.meetingAdmission.update({
          where: { id: admission.id },
          data: { state: "denied", deniedAt: new Date() },
        });
        await meetingAudit(room.id, user.id, "host.deny", "success", { admissionId: admission.id }, ip);
        return NextResponse.json({ ok: true });
      }
      case "remove": {
        const participant = room.participants.find((p) => p.id === parsed.data.participantId);
        if (!participant) {
          return NextResponse.json({ ok: false, code: "invalid", message: "Participant not found." }, { status: 404 });
        }
        if (participant.role === "host") {
          return NextResponse.json({ ok: false, code: "invalid", message: "The host can't be removed." }, { status: 400 });
        }
        // Disconnect from the media room, mark removed, ban re-entry.
        await removeProviderParticipant(room.providerRoomId, `p_${participant.id}`).catch(() => undefined);
        await prisma.meetingParticipant.update({
          where: { id: participant.id },
          data: { removedAt: new Date(), leftAt: new Date() },
        });
        await prisma.meetingAdmission.upsert({
          where: { meetingRoomId_guestKey: { meetingRoomId: room.id, guestKey: participant.guestKey ?? `u_${participant.userId ?? participant.id}` } },
          create: {
            meetingRoomId: room.id,
            userId: participant.userId,
            guestKey: participant.guestKey ?? `u_${participant.userId ?? participant.id}`,
            name: participant.name,
            state: "removed",
            removedAt: new Date(),
          },
          update: { state: "removed", removedAt: new Date() },
        }).catch(() => undefined);
        await meetingAudit(room.id, user.id, "host.remove", "success", { participantId: participant.id }, ip);
        return NextResponse.json({ ok: true });
      }
      case "mute-request": {
        // Advisory mute request: sets a flag the participant's client shows;
        // we do NOT force-mute the track server-side — the client honors it.
        const participant = room.participants.find((p) => p.id === parsed.data.participantId);
        if (!participant) {
          return NextResponse.json({ ok: false, code: "invalid", message: "Participant not found." }, { status: 404 });
        }
        await prisma.meetingParticipant.update({
          where: { id: participant.id },
          data: { muteRequestedAt: new Date() },
        });
        await meetingAudit(room.id, user.id, "host.mute-request", "success", { participantId: participant.id }, ip);
        return NextResponse.json({ ok: true });
      }
      case "lock":
      case "unlock": {
        await meetingAudit(room.id, user.id, action === "lock" ? "room.lock" : "room.unlock", "success", {}, ip);
        return NextResponse.json({ ok: true, locked: action === "lock" });
      }
      case "promote":
      case "demote": {
        const participant = room.participants.find((p) => p.id === parsed.data.participantId);
        if (!participant || participant.role === "host") {
          return NextResponse.json({ ok: false, code: "invalid", message: "Participant not found." }, { status: 404 });
        }
        await prisma.meetingParticipant.update({
          where: { id: participant.id },
          data: { role: action === "promote" ? "cohost" : "participant" },
        });
        await meetingAudit(room.id, user.id, `host.${action}`, "success", { participantId: participant.id }, ip);
        return NextResponse.json({ ok: true });
      }
      case "end": {
        // End for everyone: close the provider room, mark records ended.
        await closeProviderRoom(room.providerRoomId);
        await prisma.meetingRoom.update({
          where: { id: room.id },
          data: { status: "ended", endedAt: new Date() },
        });
        await prisma.meetingRecord.update({
          where: { id: meetingRecordId },
          data: { status: "completed" },
        });
        await prisma.meetingParticipant.updateMany({
          where: { meetingRoomId: room.id, leftAt: null },
          data: { leftAt: new Date() },
        });
        await meetingAudit(room.id, user.id, "host.end", "success", { title: room.meetingRecord.title }, ip);
        return NextResponse.json({ ok: true });
      }
    }
  } catch (error) {
    console.error(`host action ${action} failed`, error);
    await meetingAudit(room.id, user.id, `host.${action}`, "failure", {
      error: error instanceof Error ? error.message : "unknown",
    }, ip);
    return NextResponse.json({ ok: false, code: "server-error", message: "That action failed. Try again." }, { status: 500 });
  }
}

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  // Room state poll for host UI: waiting admissions + locked state.
  const { id: meetingRecordId } = await params;
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized" }, { status: 401 });
  }
  const room = await prisma.meetingRoom.findUnique({
    where: { meetingRecordId },
    include: { meetingRecord: { select: { userId: true, organizationId: true } }, admissions: true },
  });
  if (!room) {
    return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  }
  const isOrganizer = (await meetingAuthority(user.id, room.meetingRecord)) !== null;
  const me = await prisma.meetingParticipant.findFirst({
    where: { meetingRoomId: room.id, userId: user.id },
  });
  if (!isOrganizer && me?.role !== "cohost") {
    return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  }
  return NextResponse.json({
    ok: true,
    locked: await isRoomLocked(room.id),
    waiting: room.admissions
      .filter((a) => a.state === "waiting")
      .map((a) => ({ id: a.id, name: a.name, requestedAt: a.requestedAt.toISOString() })),
  });
}
