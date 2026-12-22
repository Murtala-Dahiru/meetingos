import { NextResponse } from "next/server";
import { meetingAuthority } from "@/lib/server/tenant";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import {
  admitToRoom,
  evaluateJoin,
  loadMeetingContext,
  resolveRequester,
} from "@/lib/server/meetings/authorization";
import {
  ensureProviderRoom,
  meetingAudit,
} from "@/lib/server/meetings/livekit";

/**
 * POST /api/meetings/join
 *
 * The single entry point into a live meeting. Server-side it:
 *   1. resolves identity (session user or cookie-signed guest),
 *   2. loads the canonical meeting + room + policy,
 *   3. evaluates access (lock, passcode, waiting room, guest policy, bans),
 *   4. only then admits and mints a scoped, short-lived LiveKit token.
 *
 * The browser NEVER supplies role, identity, or room id — only the meeting
 * code/slug and an optional display name + passcode.
 */

const bodySchema = z.object({
  meetingId: z.string().trim().min(1).max(64),
  displayName: z.string().trim().max(80).optional(),
  passcode: z.string().max(100).optional(),
});

// Friendly reason copy shown on the pre-join / join screens.
const DENY_COPY: Record<string, string> = {
  "not-found": "We couldn't find that meeting. Check the link or code and try again.",
  "not-configured":
    "Video infrastructure isn't configured on this deployment. Ask your administrator.",
  ended: "This meeting has ended.",
  expired: "This meeting link has expired.",
  cancelled: "This meeting was cancelled.",
  locked: "The host locked this meeting — nobody new can join right now.",
  "guests-disallowed": "This meeting doesn't allow guest joining. Sign in to join.",
  "passcode-required": "This meeting requires a passcode.",
  "passcode-invalid": "That passcode doesn't match. Try again or ask the host.",
  "waiting-room": "waiting-room", // handled by the client (shows waiting UI)
  removed: "You were removed from this meeting by the host.",
  denied: "The host denied your join request for this meeting.",
};

export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = rateLimit(`meetings-join:${ip}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "rate-limited", message: "Too many join attempts. Wait a minute." },
      { status: 429 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "invalid", message: "Enter a valid meeting link or code." },
      { status: 400 },
    );
  }
  const { meetingId, displayName, passcode } = parsed.data;

  // Resolve identity: session user first, then guest cookie.
  const requester = await resolveRequester(displayName);

  // Accept canonical record id, provider room id (mtg_…), or join code.
  const record = await resolveMeeting(meetingId);
  if (!record) {
    return NextResponse.json(
      { ok: false, code: "not-found", message: DENY_COPY["not-found"] },
      { status: 404 },
    );
  }

  const ctx = await loadMeetingContext(record.id);
  if (!ctx) {
    return NextResponse.json(
      { ok: false, code: "not-found", message: DENY_COPY["not-found"] },
      { status: 404 },
    );
  }

  // Organizer (still a member of the meeting's org) or org owner/admin — admitted as host.
  const isOrganizer = (await meetingAuthority(requester.userId, ctx.record)) !== null;

  const decision = await evaluateJoin(ctx, requester, passcode, isOrganizer);

  if (!decision.allowed && decision.reason === "waiting-room") {
    // Create/refresh the admission request so the host sees it.
    if (ctx.room) {
      await upsertAdmission(ctx.room.id, requester);
      await meetingAudit(ctx.room.id, requester.userId, "join.waiting", "success", {
        name: requester.name,
      }, ip);
    }
    return NextResponse.json(
      {
        ok: false,
        code: "waiting-room",
        message: "You're in the waiting room — the host will let you in shortly.",
        waiting: true,
        meetingTitle: ctx.record.title,
      },
      { status: 200 }, // 200: not an error, a state
    );
  }

  if (!decision.allowed) {
    const reason = decision.reason ?? "denied";
    if (ctx.room) {
      await meetingAudit(ctx.room.id, requester.userId, "join.denied", "denied", {
        reason,
        name: requester.name,
      }, ip);
    }
    return NextResponse.json(
      {
        ok: false,
        code: reason,
        message: DENY_COPY[reason] ?? "You can't join this meeting.",
      },
      { status: reason === "not-found" ? 404 : 403 },
    );
  }

  // Admitted: ensure the provider room exists, then mint the scoped token.
  try {
    await ensureProviderRoom(record.id);
  } catch (error) {
    await meetingAudit(ctx.room?.id ?? null, requester.userId, "join.failure", "failure", {
      step: "ensure-room",
      error: error instanceof Error ? error.message : "unknown",
    }, ip);
    return NextResponse.json(
      {
        ok: false,
        code: "media-error",
        message: "The video room couldn't be reached. Try again in a moment.",
      },
      { status: 502 },
    );
  }

  const role = isOrganizer
    ? "host"
    : requester.userId
      ? "participant"
      : "guest";
  const admission = await admitToRoom(ctx, requester, role);

  // Clear any waiting admission (guest was just admitted).
  if (ctx.room) {
    await prisma.meetingAdmission.updateMany({
      where: {
        meetingRoomId: ctx.room.id,
        OR: [{ userId: requester.userId ?? "" }, { guestKey: requester.guestKey ?? "" }],
        state: "waiting",
      },
      data: { state: "admitted", admittedAt: new Date() },
    }).catch(() => undefined);
    await meetingAudit(ctx.room.id, requester.userId, "join.admitted", "success", {
      name: requester.name,
      role,
    }, ip);
  }

  return NextResponse.json({
    ok: true,
    meeting: {
      id: ctx.record.id,
      title: ctx.record.title,
      purpose: ctx.record.purpose,
      state: ctx.room?.status ?? "reserved",
    },
    participant: admission.participant,
    token: admission.token,
    wsUrl: admission.wsUrl,
  });
}

/** Resolves a meeting by record id, provider room id, or short join code. */
async function resolveMeeting(meetingId: string) {
  const raw = meetingId.trim();
  // Try canonical record id first.
  const byId = await prisma.meetingRecord.findUnique({ where: { id: raw } });
  if (byId) return byId;
  // Provider room mapping (mtg_<recordId>).
  if (raw.startsWith("mtg_")) {
    const byRoom = await prisma.meetingRoom.findUnique({
      where: { providerRoomId: raw },
      include: { meetingRecord: true },
    });
    if (byRoom) return byRoom.meetingRecord;
  }
  return null;
}

async function upsertAdmission(
  meetingRoomId: string,
  requester: { userId: string | null; guestKey: string | null; name: string },
) {
  const existing = await prisma.meetingAdmission.findFirst({
    where: {
      meetingRoomId,
      OR: [
        { userId: requester.userId ?? "__none__" },
        { guestKey: requester.guestKey ?? "__none__" },
      ],
    },
    orderBy: { requestedAt: "desc" },
  });
  if (existing) {
    if (existing.state === "denied" || existing.state === "removed") return existing;
    await prisma.meetingAdmission.update({
      where: { id: existing.id },
      data: { requestedAt: new Date(), state: "waiting" },
    });
    return existing;
  }
  const admission = await prisma.meetingAdmission.create({
    data: {
      meetingRoomId,
      userId: requester.userId,
      guestKey: requester.guestKey,
      name: requester.name,
      state: "waiting",
    },
  });
  // Notify the meeting owner once per new waiting request.
  const room = await prisma.meetingRoom.findUnique({
    where: { id: meetingRoomId },
    include: { meetingRecord: { select: { userId: true, title: true } } },
  });
  if (room) {
    await prisma.notification
      .create({
        data: {
          userId: room.meetingRecord.userId,
          kind: "system",
          title: `${requester.name} is waiting to join`,
          body: `${requester.name} is in the waiting room for “${room.meetingRecord.title}”.`,
          href: `/meetings/join/${room.meetingRecordId}`,
        },
      })
      .catch(() => undefined);
  }
  return admission;
}

export async function GET() {
  // Reserved for future join-code lookup UI.
  return NextResponse.json({ ok: false, code: "method-not-allowed" }, { status: 405 });
}
