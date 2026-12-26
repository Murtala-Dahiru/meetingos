import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { meetingAuthority } from "@/lib/server/tenant";
import { reportError } from "@/lib/server/report-error";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";
import { entryOf, findLink, giveGrant, linkExpired } from "@/lib/server/meetings/guest-access";
import {
  admitToRoom,
  belongsTo,
  ensureMeetingRoom,
  evaluateJoin,
  findSeat,
  loadMeetingContext,
  resolveJoiner,
  roleFor,
  rowsOf,
  type MeetingContext,
  type Requester,
} from "@/lib/server/meetings/authorization";
import { currentOccurrenceId } from "@/lib/server/meetings/lifecycle";
import { ensureProviderRoom, livekitConfigured, meetingAudit, sendSignal } from "@/lib/server/meetings/livekit";

/**
 * POST /api/meetings/join — the single entry point into a live meeting.
 *
 * The browser supplies the secret of a link or, for people with an account,
 * the meeting id; and an optional guest name and passcode.
 * Role, identity and room are resolved here; a token is minted only after the
 * access rules pass.
 */

const bodySchema = z.object({
  meetingId: z.string().trim().min(1).max(64).optional(),
  link: z.string().trim().max(64).optional(),
  displayName: z.string().trim().max(80).optional(),
  passcode: z.string().max(100).optional(),
}).refine((value) => value.link || value.meetingId);

/** More people than this at once are not a queue any more. */
const MAX_WAITING = 200;

const DENY_COPY: Record<string, string> = {
  "not-found": "We couldn't find that meeting. Check the link or code and try again.",
  "not-configured": "Video isn't set up on this server yet. The meeting's workspace still works.",
  ended: "This meeting has ended.",
  "link-required": "This link doesn't work any more. Ask the host for a new one.",
  "invited-only": "Only invited people can join this meeting. Sign in with the address that was invited, or use the link from your invitation.",
  full: "Too many people are waiting to join. Try again in a few minutes.",
  expired: "This meeting link has expired.",
  cancelled: "This meeting was cancelled.",
  locked: "The host locked this meeting. Nobody new can join right now.",
  "guests-disallowed": "This meeting doesn't allow guests. Sign in to join.",
  "passcode-required": "This meeting needs a passcode.",
  "passcode-invalid": "That passcode doesn't match. Try again or ask the host.",
  removed: "You were removed from this meeting by the host.",
  denied: "The host denied your request to join this meeting.",
};

const refuse = (code: string, status: number, message = DENY_COPY[code] ?? "You can't join this meeting.") =>
  NextResponse.json({ ok: false, code, message }, { status });

export async function POST(request: Request) {
  const ip = clientIp(request);
  if (!rateLimit(`meetings-join:${ip}`, 30, 60_000).allowed) {
    return refuse("rate-limited", 429, "Too many join attempts. Wait a minute.");
  }
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return refuse("invalid", 400, "Enter a valid meeting link or code.");
  const { displayName, passcode } = parsed.data;

  // Independent questions are asked at the same time: joining should feel immediate.
  const [link, requester] = await Promise.all([parsed.data.link ? findLink(parsed.data.link) : null, resolveJoiner(displayName)]);
  if (parsed.data.link && !link) return refuse("link-required", 403);
  const id = link?.meetingRecordId ?? parsed.data.meetingId!.replace(/^mtg_/, "");
  let ctx = await loadMeetingContext(id);
  // An unknown id gets the same answer as one that isn't enough.
  if (!ctx) return requester.userId ? refuse("not-found", 404) : refuse("link-required", 403);
  const current = await currentOccurrenceId(ctx);
  if (current !== ctx.id) ctx = (await loadMeetingContext(current)) ?? ctx;

  const hasAuthority = (await meetingAuthority(requester.userId, ctx)) !== null;
  if (!ctx.room && ctx.status === "scheduled" && livekitConfigured()) {
    await ensureMeetingRoom(ctx.id);
    ctx = (await loadMeetingContext(ctx.id))!;
  }

  if (!hasAuthority) {
    if (link && !link.revokedAt) {
      if (await linkExpired(ctx)) return refuse("expired", 403);
      await giveGrant(ctx.id, requester, link.id);
    } else if (!link && ctx.guestAccess?.idLinkOpen && (await entryOf(ctx.id, requester)).open) {
      await giveGrant(ctx.id, requester, null);
    }
  }

  // Guessing a passcode is limited per person and per meeting, on all servers together.
  // Only for people who got this far: others must not be able to use up the attempts.
  if (passcode && !hasAuthority && ctx.accessPolicy?.passcodeHash && ((requester.user && (await belongsTo(ctx, requester.user))) || (await entryOf(ctx.id, requester)).open)) {
    const [mine, all] = await Promise.all([sharedRateLimit(`meeting-passcode:${ctx.id}:${ip}`, 10, 10 * 60_000), sharedRateLimit(`meeting-passcode:${ctx.id}`, 300, 10 * 60_000)]);
    if (!mine || !all) return refuse("rate-limited", 429, "Too many passcode attempts. Wait ten minutes.");
  }

  const decision = await evaluateJoin(ctx, requester, passcode, hasAuthority);
  if (!decision.allowed && decision.reason === "waiting-room" && ctx.room) {
    if (!(await requestAdmission(ctx, ctx.room, requester))) return refuse("full", 429);
    // Not an error: the client shows the waiting room.
    return NextResponse.json({ ok: false, code: "waiting-room", waiting: true, meeting: { id: ctx.id, title: ctx.title } });
  }
  if (!decision.allowed) {
    const reason = decision.reason ?? "denied";
    await meetingAudit(ctx.room?.id ?? null, requester.userId, "join.denied", "denied", { reason, name: requester.name }, ip);
    return refuse(reason, 403);
  }

  let startedAtMs: number;
  let seat: Awaited<ReturnType<typeof findSeat>>;
  try {
    [{ startedAtMs }, seat] = await Promise.all([ensureProviderRoom(ctx.id), findSeat(ctx.room!.id, requester)]);
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown";
    // Wrong keys or a server that is down stop every meeting, so somebody has to hear of it.
    reportError(error, { kind: "request", where: "/api/meetings/join (video server)", method: "POST" });
    await meetingAudit(ctx.room?.id ?? null, requester.userId, "join.failure", "failure", { step: "ensure-room", error: detail }, ip);
    return refuse("media-error", 502, "The video room couldn't be reached. Try again in a moment.");
  }

  const [admitted, host] = await Promise.all([
    admitToRoom(ctx, requester, hasAuthority, seat),
    prisma.user.findUnique({ where: { id: ctx.userId }, select: { name: true } }),
    prisma.meetingAdmission.updateMany({
      where: { meetingRoomId: ctx.room!.id, ...rowsOf(requester), state: "waiting" },
      data: { state: "admitted", admittedAt: new Date() },
    }),
    meetingAudit(ctx.room!.id, requester.userId, "join.admitted", "success", { name: requester.name, role: roleFor(requester, hasAuthority, seat) }, ip),
  ]);

  return NextResponse.json({
    ok: true,
    meeting: { id: ctx.id, title: ctx.title, hostName: host?.name ?? "", startedAtMs },
    participant: admitted.participant,
    token: admitted.token,
    wsUrl: admitted.wsUrl,
  });
}

/** Puts somebody in the queue. False when it is full. */
async function requestAdmission(ctx: MeetingContext, room: NonNullable<MeetingContext["room"]>, requester: Requester): Promise<boolean> {
  const mine = { meetingRoomId: room.id, ...rowsOf(requester) };
  const existing = await prisma.meetingAdmission.findFirst({ where: mine, orderBy: { requestedAt: "desc" } });
  if (existing) {
    await prisma.meetingAdmission.update({ where: { id: existing.id }, data: { name: requester.name, state: "waiting" } });
    if (existing.state === "waiting") return true;
  } else {
    if ((await prisma.meetingAdmission.count({ where: { meetingRoomId: room.id, state: "waiting" } })) >= MAX_WAITING) return false;
    await prisma.meetingAdmission.create({
      data: { meetingRoomId: room.id, userId: requester.userId, guestKey: requester.guestKey, name: requester.name, state: "waiting" },
    });
    await prisma.notification
      .create({
        data: {
          userId: ctx.userId,
          kind: "system",
          title: `${requester.name} is waiting to join`,
          body: `${requester.name} is in the waiting room for “${ctx.title}”.`,
          href: `/meetings/join/${ctx.id}`,
        },
      })
      .catch(() => undefined);
  }
  await meetingAudit(room.id, requester.userId, "join.waiting", "success", { name: requester.name });
  // Hosts in the room look at the queue again right away.
  if (room.status === "active") await sendSignal(room.providerRoomId, { kind: "waiting" });
  return true;
}
