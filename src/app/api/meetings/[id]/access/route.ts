import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { belongsTo, getRoomAccess, loadMeetingContext } from "@/lib/server/meetings/authorization";
import { linkTokenFor, meetPath, resetLink, revokePersonalLink } from "@/lib/server/meetings/guest-access";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { recheckWorkspaceAccess } from "@/lib/server/meetings/workspace-bus";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * /api/meetings/[id]/access — the meeting's link, and who was given one.
 *
 * GET           the link to share, for people who belong to the meeting
 * GET ?people   also who was invited and who came, for hosts
 * POST          invite somebody, copy or take back a link, for hosts
 */

const address = z.string().trim().toLowerCase().max(254).pipe(z.email());
const bodySchema = z.discriminatedUnion("action", [
  /** The old link stops working and a new one takes its place. */
  z.object({ action: z.literal("reset-link") }),
  /** Invites this address, if it wasn't yet, and returns its own link. */
  z.object({ action: z.literal("invite"), email: address }),
  /** Takes the invitation made here and its link back. */
  z.object({ action: z.literal("uninvite"), email: address }),
]);

const fail = (code: string, message: string, status: number) => NextResponse.json({ ok: false, code, message }, { status });
const notFound = () => fail("not-found", "Meeting not found.", 404);

export interface AccessPerson {
  email: string;
  name: string;
  /** "calendar" people are changed in Calendar, the others here. */
  from: "calendar" | "link";
  rsvp: string;
  hasLink: boolean;
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx) return notFound();
  const access = await getRoomAccess(ctx);
  const { user } = access.requester;
  if (!user || !(access.authority || (await belongsTo(ctx, user)))) return notFound();
  if (ctx.guestAccess?.invitedOnly && !access.isHost) return fail("forbidden", "Only the host can share this meeting.", 403);
  if (ctx.status !== "scheduled") return fail("ended", "This meeting is over.", 409);
  const path = meetPath(await linkTokenFor(ctx.id, null, user.id));
  if (!new URL(request.url).searchParams.has("people")) return NextResponse.json({ ok: true, path });
  if (!access.isHost) return fail("forbidden", "Only the host can see this.", 403);

  const [invitations, event, links, came] = await Promise.all([
    prisma.meetingInvitation.findMany({ where: { meetingRecordId: ctx.id, status: { in: ["pending", "accepted"] } }, orderBy: { invitedAt: "asc" }, take: 300 }),
    ctx.calendarEventId ? prisma.eventParticipant.findMany({ where: { eventId: ctx.calendarEventId, role: { not: "organizer" } }, orderBy: { name: "asc" }, take: 300 }) : [],
    prisma.meetingLink.findMany({ where: { meetingRecordId: ctx.id, revokedAt: null, email: { not: null } }, select: { email: true } }),
    ctx.room
      ? prisma.meetingParticipant.findMany({
          where: { meetingRoomId: ctx.room.id, OR: [{ joinedAt: { not: null } }, { removedAt: { not: null } }] },
          orderBy: { joinedAt: "asc" },
          take: 300,
          select: { id: true, name: true, role: true, joinedAt: true, leftAt: true, removedAt: true },
        })
      : [],
  ]);
  const withLink = new Set(links.map((link) => link.email));
  const invited = new Map<string, AccessPerson>();
  for (const person of event) {
    const email = person.emailAddress.toLowerCase();
    invited.set(email, { email, name: person.name, from: "calendar", rsvp: person.rsvp, hasLink: withLink.has(email) });
  }
  for (const item of invitations) {
    const email = item.email.toLowerCase();
    if (!invited.has(email)) invited.set(email, { email, name: "", from: "link", rsvp: item.status, hasLink: withLink.has(email) });
  }
  return NextResponse.json({
    ok: true,
    path,
    invited: [...invited.values()],
    came: came.map((person) => ({
      id: person.id,
      name: person.name,
      role: person.role,
      state: person.removedAt ? "removed" : person.leftAt ? "left" : "here",
    })),
  });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("invalid", "Enter a valid email address.", 400);
  const input = parsed.data;
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx) return notFound();
  const access = await getRoomAccess(ctx);
  const actorId = access.requester.userId;
  if (!actorId) return fail("unauthorized", "Sign in.", 401);
  const ip = clientIp(request);
  if (!access.isHost) {
    await meetingAudit(ctx.room?.id ?? null, actorId, `access.${input.action}`, "denied", { reason: "not-host" }, ip);
    return fail("forbidden", "Only the host can do that.", 403);
  }
  if (ctx.status !== "scheduled") return fail("ended", "This meeting is over.", 409);
  if (!rateLimit(`meetings-access:${actorId}`, 40, 60_000).allowed) return fail("rate-limited", "Slow down a little.", 429);

  let path: string | null = null;
  if (input.action === "reset-link") {
    path = meetPath(await resetLink(ctx.id, actorId));
    recheckWorkspaceAccess(ctx.id);
  } else if (input.action === "invite") {
    const planned = ctx.calendarEventId && (await prisma.eventParticipant.findFirst({ where: { eventId: ctx.calendarEventId, emailAddress: input.email }, select: { id: true } }));
    if (!planned) {
      await prisma.meetingInvitation.upsert({
        where: { meetingRecordId_email: { meetingRecordId: ctx.id, email: input.email } },
        create: { meetingRecordId: ctx.id, email: input.email, invitedByUserId: actorId },
        update: { status: "pending" },
      });
    }
    path = meetPath(await linkTokenFor(ctx.id, input.email, actorId));
  } else {
    await prisma.meetingInvitation.updateMany({ where: { meetingRecordId: ctx.id, email: input.email }, data: { status: "revoked" } });
    await revokePersonalLink(ctx.id, input.email);
    recheckWorkspaceAccess(ctx.id);
  }
  await meetingAudit(ctx.room?.id ?? null, actorId, `access.${input.action}`, "success", input.action === "reset-link" ? {} : { email: input.email }, ip);
  return NextResponse.json({ ok: true, path });
}
