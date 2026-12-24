import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { NextResponse } from "next/server";
import { z } from "zod";
import { hashPassword } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { ensureMeetingRoom, getRoomAccess, isRoomLocked, loadMeetingContext, publishRights } from "@/lib/server/meetings/authorization";
import { endMeeting, participantLeft, reopenMeeting } from "@/lib/server/meetings/lifecycle";
import {
  identityOf,
  meetingAudit,
  muteMicrophone,
  removeProviderParticipant,
  sendSignal,
  updateProviderParticipant,
} from "@/lib/server/meetings/livekit";
import { HAND_ATTRIBUTE } from "@/lib/meetings/signals";
import { disconnectActor, recheckWorkspaceAccess } from "@/lib/server/meetings/workspace-bus";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/**
 * POST /api/meetings/[id]/host — host and co-host actions.
 *
 * Every call checks the database for the caller's role in THIS meeting. The
 * media server then enforces the result, so nothing depends on the other
 * person's browser cooperating.
 */

const policy = z.enum(["everyone", "members", "host-and-cohost", "host-only"]);
const target = { participantId: z.string().min(1).max(64) };
const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("admit"), admissionId: z.string().min(1).max(64) }),
  z.object({ action: z.literal("deny"), admissionId: z.string().min(1).max(64) }),
  z.object({ action: z.literal("admit-all") }),
  z.object({ action: z.literal("mute"), ...target }),
  z.object({ action: z.literal("mute-all") }),
  z.object({ action: z.literal("ask-unmute"), ...target }),
  z.object({ action: z.literal("lower-hand"), ...target }),
  z.object({ action: z.literal("stop-share"), ...target }),
  z.object({ action: z.literal("remove"), ...target }),
  z.object({ action: z.literal("promote"), ...target }),
  z.object({ action: z.literal("demote"), ...target }),
  z.object({ action: z.literal("lock") }),
  z.object({ action: z.literal("unlock") }),
  z.object({ action: z.literal("transcript-start") }),
  z.object({ action: z.literal("transcript-stop") }),
  z.object({
    action: z.literal("settings"),
    waitingRoomEnabled: z.boolean().optional(),
    guestsAllowed: z.boolean().optional(),
    invitedOnly: z.boolean().optional(),
    screenSharePolicy: policy.optional(),
    chatPolicy: policy.optional(),
    /** Null takes it away. */
    passcode: z.string().trim().min(4).max(100).nullable().optional(),
  }),
  z.object({ action: z.literal("end") }),
  z.object({ action: z.literal("reopen") }),
]);

/** Someone whose page stopped asking has left the queue. */
const STILL_WAITING_MS = 45_000;

/** A meeting planned in Calendar gets its room when somebody first needs it, also to set its rules. */
async function contextOf(id: string) {
  const ctx = await loadMeetingContext(id);
  if (!ctx || ctx.room || !(await getRoomAccess(ctx)).authority) return ctx;
  await ensureMeetingRoom(ctx.id);
  return loadMeetingContext(id);
}

const fail = (code: string, message: string, status: number) => NextResponse.json({ ok: false, code, message }, { status });

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ip = clientIp(request);
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("invalid", "Invalid action.", 400);
  const input = parsed.data;
  const ctx = await contextOf((await params).id);
  if (!ctx?.room) return fail("not-found", "Meeting not found.", 404);
  const { room } = ctx;
  const access = await getRoomAccess(ctx);
  const actorId = access.requester.userId;
  if (!actorId) return fail("unauthorized", "Sign in.", 401);
  // Ending, reopening and appointing co-hosts stay with whoever answers for the meeting.
  const ownerOnly = ["promote", "demote", "end", "reopen"].includes(input.action);
  if (ownerOnly ? !access.authority : !access.isHost) {
    await meetingAudit(room.id, actorId, `host.${input.action}`, "denied", { reason: "not-host" }, ip);
    return fail("forbidden", ownerOnly && access.isHost ? "Only the host can do that, not a co-host." : "Only the host can do that.", 403);
  }
  if (!rateLimit(`meetings-host:${actorId}`, 60, 60_000).allowed) return fail("rate-limited", "Slow down a little.", 429);

  const by = access.participant?.name ?? access.requester.name;
  const audit = (detail: Record<string, unknown> = {}) => meetingAudit(room.id, actorId, `host.${input.action}`, "success", detail, ip);

  try {
    switch (input.action) {
      case "admit":
      case "deny": {
        const now = new Date();
        const changed = await prisma.meetingAdmission.updateMany({
          where: { id: input.admissionId, meetingRoomId: room.id, state: "waiting" },
          data: input.action === "admit" ? { state: "admitted", admittedAt: now } : { state: "denied", deniedAt: now },
        });
        if (changed.count === 0) return fail("not-found", "They are no longer waiting.", 404);
        await audit({ admissionId: input.admissionId });
        return NextResponse.json({ ok: true });
      }
      case "admit-all": {
        const changed = await prisma.meetingAdmission.updateMany({
          where: { meetingRoomId: room.id, state: "waiting", updatedAt: { gte: new Date(Date.now() - STILL_WAITING_MS) } },
          data: { state: "admitted", admittedAt: new Date() },
        });
        await audit({ count: changed.count });
        return NextResponse.json({ ok: true, count: changed.count });
      }
      case "lock":
      case "unlock": {
        await meetingAudit(room.id, actorId, `room.${input.action}`, "success", {}, ip);
        await sendSignal(room.providerRoomId, { kind: "policy" });
        return NextResponse.json({ ok: true, locked: input.action === "lock" });
      }
      case "transcript-start":
      case "transcript-stop": {
        if (room.status !== "active") return fail("invalid", "The meeting isn't running.", 409);
        const active = input.action === "transcript-start";
        if (active && !(await getOrgPolicy(ctx.organizationId)).allowTranscription) return fail("organization", "Your organization doesn't allow transcripts.", 403);
        await meetingAudit(room.id, actorId, `transcript.${active ? "start" : "stop"}`, "success", {}, ip);
        await sendSignal(room.providerRoomId, { kind: "transcript", active, by });
        return NextResponse.json({ ok: true });
      }
      case "mute-all": {
        const present = await prisma.meetingParticipant.findMany({
          where: { meetingRoomId: room.id, leftAt: null, removedAt: null, role: { notIn: ["host", "cohost"] } },
          select: { id: true },
        });
        const results = await Promise.allSettled(present.map((person) => muteMicrophone(room.providerRoomId, identityOf(person.id))));
        const muted = present.filter((_, index) => {
          const result = results[index]!;
          return result.status === "fulfilled" && result.value > 0;
        });
        if (muted.length) await sendSignal(room.providerRoomId, { kind: "muted", by }, muted.map((person) => identityOf(person.id)));
        await audit({ count: muted.length });
        return NextResponse.json({ ok: true, count: muted.length });
      }
      case "settings": {
        const { action: _action, passcode, invitedOnly, ...rules } = input;
        void _action;
        if (passcode !== undefined && !access.authority) return fail("forbidden", "Only the host can change the passcode, not a co-host.", 403);
        const organization = await getOrgPolicy(ctx.organizationId);
        if (rules.guestsAllowed && !organization.guestsInMeetings) return fail("organization", "Your organization doesn't allow people without an account in meetings.", 403);
        if (rules.waitingRoomEnabled === false && organization.requireWaitingRoom) return fail("organization", "Your organization requires a waiting room.", 403);
        const change = { ...rules, ...(passcode === undefined ? {} : { passcodeHash: passcode === null ? null : hashPassword(passcode) }) };
        const saved = await prisma.meetingAccessPolicy.upsert({
          where: { meetingRecordId: ctx.id },
          create: { meetingRecordId: ctx.id, ...change },
          update: change,
        });
        if (invitedOnly !== undefined) {
          await prisma.meetingGuestAccess.upsert({ where: { meetingRecordId: ctx.id }, create: { meetingRecordId: ctx.id, invitedOnly }, update: { invitedOnly } });
        }
        // Who no longer may come in leaves the queue; their page asks again and hears why.
        if (rules.guestsAllowed === false || invitedOnly) {
          await prisma.meetingAdmission.deleteMany({ where: { meetingRoomId: room.id, state: { in: ["waiting", "admitted"] }, ...(invitedOnly ? {} : { userId: null }) } });
        }
        if (change.screenSharePolicy && room.status === "active") {
          const present = await prisma.meetingParticipant.findMany({ where: { meetingRoomId: room.id, leftAt: null, removedAt: null } });
          await Promise.allSettled(
            present.map((person) =>
              updateProviderParticipant(room.providerRoomId, identityOf(person.id), { rights: publishRights(person, saved) }),
            ),
          );
        }
        await sendSignal(room.providerRoomId, { kind: "policy" });
        // The passcode itself, or its hash, has no place in a log.
        await audit({ ...rules, ...(invitedOnly === undefined ? {} : { invitedOnly }), ...(passcode === undefined ? {} : { passcode: passcode === null ? "removed" : "set" }) });
        return NextResponse.json({ ok: true });
      }
      case "end": {
        await endMeeting(room.id);
        await audit({ title: ctx.title });
        return NextResponse.json({ ok: true });
      }
      case "reopen": {
        if (!(await reopenMeeting(room.id))) return fail("invalid", "This meeting hasn't ended.", 409);
        await audit();
        return NextResponse.json({ ok: true });
      }
    }

    // The rest act on one person in this room.
    const person = await prisma.meetingParticipant.findFirst({
      where: { id: input.participantId, meetingRoomId: room.id, removedAt: null },
    });
    if (!person) return fail("not-found", "They are no longer in this meeting.", 404);
    if (person.role === "host" && person.userId !== actorId) return fail("invalid", "You can't do that to the host.", 400);
    const identity = identityOf(person.id);
    switch (input.action) {
      case "mute":
        if ((await muteMicrophone(room.providerRoomId, identity)) > 0) {
          await sendSignal(room.providerRoomId, { kind: "muted", by }, [identity]);
        }
        break;
      case "ask-unmute":
        await sendSignal(room.providerRoomId, { kind: "ask-unmute", by }, [identity]);
        break;
      case "lower-hand":
        await updateProviderParticipant(room.providerRoomId, identity, { attributes: { [HAND_ATTRIBUTE]: "" } });
        break;
      case "stop-share": {
        // Taking the right away makes the media server drop the shared screen;
        // giving it back lets them share again later.
        const rights = publishRights(person, ctx.accessPolicy);
        await updateProviderParticipant(room.providerRoomId, identity, { rights: { ...rights, canShareScreen: false } });
        await updateProviderParticipant(room.providerRoomId, identity, { rights });
        await sendSignal(room.providerRoomId, { kind: "share-stopped", by }, [identity]);
        break;
      }
      case "remove": {
        if (person.role === "host") return fail("invalid", "The host can't be removed.", 400);
        const now = new Date();
        const mine = person.userId ? { userId: person.userId } : { guestKey: person.guestKey };
        // Barred first, then disconnected: the other order leaves a gap to rejoin.
        await prisma.$transaction([
          prisma.meetingParticipant.update({ where: { id: person.id }, data: { removedAt: now, leftAt: now, role: person.userId ? "participant" : "guest" } }),
          prisma.meetingAdmission.deleteMany({ where: { meetingRoomId: room.id, ...mine } }),
          prisma.meetingAdmission.create({
            data: { meetingRoomId: room.id, ...mine, name: person.name, state: "removed", removedAt: now },
          }),
        ]);
        await participantLeft(person.id, now);
        await removeProviderParticipant(room.providerRoomId, identity).catch(() => undefined);
        disconnectActor(ctx.id, person.userId ?? `guest:${person.id}`);
        break;
      }
      case "promote":
      case "demote": {
        if (person.role === "host") return fail("invalid", "They are already the host.", 400);
        if (!person.userId) return fail("invalid", "Only people with an account can be co-host.", 400);
        const role = input.action === "promote" ? "cohost" : "participant";
        const updated = await prisma.meetingParticipant.update({ where: { id: person.id }, data: { role } });
        await updateProviderParticipant(room.providerRoomId, identity, {
          metadata: { role, name: person.name, participantId: person.id },
          rights: publishRights(updated, ctx.accessPolicy),
        }).catch(() => undefined); // Not connected right now: the next join picks it up.
        recheckWorkspaceAccess(ctx.id);
        break;
      }
    }
    await audit({ participantId: person.id });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown";
    console.error(`[meetings] host action ${input.action} failed:`, detail);
    await meetingAudit(room.id, actorId, `host.${input.action}`, "failure", { error: detail }, ip);
    return fail("server-error", "That didn't go through. Try again.", 500);
  }
}

/** GET — the waiting room and current settings, for hosts. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await contextOf((await params).id);
  if (!ctx?.room) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  if (!(await getRoomAccess(ctx)).isHost) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  const [waiting, locked, organization] = await Promise.all([
    prisma.meetingAdmission.findMany({
      where: { meetingRoomId: ctx.room.id, state: "waiting", updatedAt: { gte: new Date(Date.now() - STILL_WAITING_MS) } },
      orderBy: { requestedAt: "asc" },
      select: { id: true, name: true, requestedAt: true, userId: true },
    }),
    isRoomLocked(ctx.room.id),
    getOrgPolicy(ctx.organizationId),
  ]);
  const policyRow = ctx.accessPolicy;
  return NextResponse.json({
    ok: true,
    locked,
    hasPasscode: Boolean(ctx.accessPolicy?.passcodeHash),
    waiting: waiting.map(({ userId, ...item }) => ({ ...item, guest: userId === null })),
    settings: {
      waitingRoomEnabled: organization.requireWaitingRoom || (policyRow?.waitingRoomEnabled ?? true),
      guestsAllowed: organization.guestsInMeetings && (policyRow?.guestsAllowed ?? true),
      invitedOnly: ctx.guestAccess?.invitedOnly ?? false,
      screenSharePolicy: policyRow?.screenSharePolicy ?? "everyone",
      chatPolicy: policyRow?.chatPolicy ?? "everyone",
    },
    /** What the organization decided; the host can't change these. */
    organization: { guests: organization.guestsInMeetings, waitingRoom: organization.requireWaitingRoom, recording: organization.allowRecording, transcription: organization.allowTranscription },
  });
}
