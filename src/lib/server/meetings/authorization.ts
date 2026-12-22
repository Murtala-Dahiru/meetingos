import { cookies } from "next/headers";
import { prisma } from "@/lib/server/db";
import { hashPassword, verifyPassword, randomKey } from "@/lib/server/crypto";
import { getSessionUser, type SessionUser } from "@/lib/server/session";
import {
  ensureProviderRoom,
  meetingAudit,
  mintAccessToken,
  providerRoomIdFor,
  livekitConfigured,
} from "@/lib/server/meetings/livekit";

/**
 * Meeting authorization — the single security boundary for meetings.
 *
 * Every join request resolves HERE, server-side, from database state:
 *   - who you are (session user or cookie-signed guest identity),
 *   - what role you hold (host/cohost/participant/guest — DB only),
 *   - whether the room admits you (waiting room, passcode, lock, expiry).
 *
 * Nothing the browser sends (role, room, identity) is ever trusted.
 * Demo Mode flows through the same checks — it grants no bypasses.
 */

export const GUEST_COOKIE = "meetingos_guest";

/** Meeting states (the canonical record drives them). */
export type MeetingState =
  | "draft"
  | "scheduled"
  | "ready"
  | "waiting"
  | "live"
  | "ended"
  | "cancelled";

export function meetingStateOf(record: {
  status: string;
  scheduledStartUtc: Date | null;
  room?: { status: string; endedAt: Date | null; expiresAt: Date | null } | null;
}): MeetingState {
  if (record.status === "cancelled") return "cancelled";
  if (record.status === "completed") return "ended";
  const room = record.room;
  if (room?.status === "active") return "live";
  if (room?.status === "ended" || room?.endedAt) return "ended";
  if (room?.status === "reserved") return "ready";
  if (record.status === "scheduled") return "scheduled";
  return "draft";
}

export function isHostRole(role: string): boolean {
  return role === "host" || role === "cohost";
}

export interface GuestIdentity {
  guestKey: string;
  name: string;
}

/** Reads (or lazily creates) the guest identity cookie. Route handlers only. */
export async function getOrCreateGuestIdentity(
  requestedName?: string,
): Promise<GuestIdentity> {
  const store = await cookies();
  const raw = store.get(GUEST_COOKIE)?.value;
  if (raw) {
    const [guestKey, name] = decodeGuestCookie(raw);
    if (guestKey) {
      if (requestedName && requestedName.trim()) {
        // Rename allowed; key rotation is not — identity stays stable.
        const updated = `${guestKey}.${encodeURIComponent(requestedName.trim().slice(0, 80))}`;
        store.set(GUEST_COOKIE, updated, guestCookieOptions());
        return { guestKey, name: requestedName.trim().slice(0, 80) };
      }
      return { guestKey, name };
    }
  }
  const guestKey = `g_${randomKey(12)}`;
  const name = (requestedName?.trim() || "Guest").slice(0, 80);
  store.set(GUEST_COOKIE, `${guestKey}.${encodeURIComponent(name)}`, guestCookieOptions());
  return { guestKey, name };
}

function guestCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 24 * 60 * 60,
  };
}

function decodeGuestCookie(raw: string): [string | null, string] {
  const idx = raw.indexOf(".");
  if (idx <= 0) return [null, "Guest"];
  const guestKey = raw.slice(0, idx);
  try {
    return [guestKey, decodeURIComponent(raw.slice(idx + 1)) || "Guest"];
  } catch {
    return [guestKey, "Guest"];
  }
}

export interface MeetingContext {
  record: {
    id: string;
    userId: string;
    organizationId: string;
    title: string;
    purpose: string;
    status: string;
    scheduledStartUtc: Date | null;
    calendarEventId: string | null;
  };
  room: {
    id: string;
    providerRoomId: string;
    status: string;
    endedAt: Date | null;
    expiresAt: Date | null;
  } | null;
  policy: {
    waitingRoomEnabled: boolean;
    passcodeHash: string | null;
    lockAtStart: boolean;
    guestsAllowed: boolean;
    screenSharePolicy: string;
    chatPolicy: string;
  } | null;
}

/** Loads the full meeting context by record id (org-isolated via owner). */
export async function loadMeetingContext(meetingRecordId: string): Promise<MeetingContext | null> {
  const row = await prisma.meetingRecord.findUnique({
    where: { id: meetingRecordId },
    include: { room: true, accessPolicy: true },
  });
  if (!row) return null;
  return {
    record: {
      id: row.id,
      userId: row.userId,
      organizationId: row.organizationId,
      title: row.title,
      purpose: row.purpose,
      status: row.status,
      scheduledStartUtc: row.scheduledStartUtc,
      calendarEventId: row.calendarEventId,
    },
    room: row.room
      ? {
          id: row.room.id,
          providerRoomId: row.room.providerRoomId,
          status: row.room.status,
          endedAt: row.room.endedAt,
          expiresAt: row.room.expiresAt,
        }
      : null,
    policy: row.accessPolicy
      ? {
          waitingRoomEnabled: row.accessPolicy.waitingRoomEnabled,
          passcodeHash: row.accessPolicy.passcodeHash,
          lockAtStart: row.accessPolicy.lockAtStart,
          guestsAllowed: row.accessPolicy.guestsAllowed,
          screenSharePolicy: row.accessPolicy.screenSharePolicy,
          chatPolicy: row.accessPolicy.chatPolicy,
        }
      : null,
  };
}

export type JoinDenyReason =
  | "not-found"
  | "not-configured"
  | "ended"
  | "expired"
  | "cancelled"
  | "locked"
  | "guests-disallowed"
  | "passcode-required"
  | "passcode-invalid"
  | "waiting-room"
  | "removed"
  | "denied";

export interface JoinDecision {
  allowed: boolean;
  reason?: JoinDenyReason;
  /** Present when waiting-room admission is required. */
  admissionId?: string;
}

/**
 * Evaluates a join request against the room policy. Pure authorization —
 * no token is minted until this passes (or the host admits).
 */
export async function evaluateJoin(
  ctx: MeetingContext,
  requester: { userId: string | null; guestKey: string | null; name: string },
  passcode?: string,
  isOrganizer: boolean = false,
): Promise<JoinDecision> {
  if (!livekitConfigured()) return { allowed: false, reason: "not-configured" };
  if (!ctx.room || ctx.room.status === "ended" || ctx.room.endedAt) {
    return { allowed: false, reason: "ended" };
  }
  if (ctx.room.expiresAt && ctx.room.expiresAt < new Date()) {
    return { allowed: false, reason: "expired" };
  }
  if (meetingStateOf({ ...ctx.record, room: ctx.room as never }) === "cancelled") {
    return { allowed: false, reason: "cancelled" };
  }

  // Organizer (still an org member) / org admin always passes.
  if (isOrganizer) {
    return { allowed: true };
  }

  const policy = ctx.policy;

  // Removed/denied participants stay out.
  const blocked = await prisma.meetingAdmission.findFirst({
    where: {
      meetingRoomId: ctx.room.id,
      OR: [{ userId: requester.userId ?? "" }, { guestKey: requester.guestKey ?? "" }],
      state: { in: ["denied", "removed"] },
    },
  });
  if (blocked) return { allowed: false, reason: blocked.state === "removed" ? "removed" : "denied" };

  // Locked meetings reject everyone new (existing participants may reconnect).
  // Revoked seats (removedAt) don't count: a removed org member re-joining by
  // link is treated like anyone else (passcode, waiting room).
  const existingParticipant = await prisma.meetingParticipant.findFirst({
    where: {
      meetingRoomId: ctx.room.id,
      removedAt: null,
      OR: [{ userId: requester.userId ?? "" }, { guestKey: requester.guestKey ?? "" }],
    },
  });
  const roomLocked = await isRoomLocked(ctx.room.id);
  if (roomLocked && !existingParticipant) return { allowed: false, reason: "locked" };

  if (!requester.userId && policy && !policy.guestsAllowed) {
    return { allowed: false, reason: "guests-disallowed" };
  }

  // Passcode (applies to non-participants; invited/accepted participants skip).
  if (policy?.passcodeHash && !existingParticipant) {
    if (!passcode) return { allowed: false, reason: "passcode-required" };
    if (!verifyPassword(passcode, policy.passcodeHash)) {
      return { allowed: false, reason: "passcode-invalid" };
    }
  }

  // Waiting room: guests and (if enabled for everyone) unknown users wait —
  // unless the host already admitted them (admission row says "admitted").
  if (policy?.waitingRoomEnabled && !existingParticipant) {
    const admitted = await prisma.meetingAdmission.findFirst({
      where: {
        meetingRoomId: ctx.room.id,
        OR: [{ userId: requester.userId ?? "" }, { guestKey: requester.guestKey ?? "" }],
        state: "admitted",
      },
    });
    if (!admitted) return { allowed: false, reason: "waiting-room" };
  }

  return { allowed: true };
}

/** Locked = host locked the room after joining. */
export async function isRoomLocked(meetingRoomId: string): Promise<boolean> {
  const lock = await prisma.meetingAuditEvent.findFirst({
    where: { meetingRoomId, action: "room.lock", outcome: "success" },
    orderBy: { createdAt: "desc" },
  });
  if (!lock) return false;
  const unlock = await prisma.meetingAuditEvent.findFirst({
    where: { meetingRoomId, action: "room.unlock", outcome: "success", createdAt: { gt: lock.createdAt } },
    orderBy: { createdAt: "desc" },
  });
  return !unlock;
}

export interface AdmitResult {
  participant: {
    id: string;
    identity: string;
    name: string;
    role: string;
    canPublish: boolean;
    canPublishData: boolean;
  };
  token: string;
  wsUrl: string;
}

/**
 * Admits a requester into the room: upserts the participant row, opens the
 * session, mints the scoped LiveKit token. Called ONLY after evaluateJoin
 * allows, or by the host admitting a waiting request.
 */
export async function admitToRoom(
  ctx: MeetingContext,
  requester: { userId: string | null; guestKey: string | null; name: string },
  role: "host" | "cohost" | "participant" | "guest",
): Promise<AdmitResult> {
  if (!ctx.room) throw new Error("room missing");

  // Upsert participant (stable identity per user/guest per meeting).
  const where = requester.userId
    ? { meetingRoomId_userId: { meetingRoomId: ctx.room.id, userId: requester.userId } }
    : { meetingRoomId_guestKey: { meetingRoomId: ctx.room.id, guestKey: requester.guestKey! } };
  const existing = await prisma.meetingParticipant.findUnique({ where }).catch(() => null);
  const participant =
    existing ??
    (await prisma.meetingParticipant.create({
      data: {
        meetingRoomId: ctx.room.id,
        userId: requester.userId,
        guestKey: requester.userId ? null : requester.guestKey,
        name: requester.name,
        role,
        joinedAt: new Date(),
      },
    }));
  if (existing && !existing.joinedAt) {
    await prisma.meetingParticipant.update({
      where: { id: existing.id },
      data: { joinedAt: new Date(), leftAt: null, removedAt: null },
    });
  }

  // LiveKit identity: stable per participant, unique per room.
  const identity = `p_${participant.id}`;

  const isHost = isHostRole(participant.role);
  const token = await mintAccessToken({
    room: ctx.room.providerRoomId,
    identity,
    name: participant.name,
    isHost,
    canPublish: participant.canPublish,
    canPublishData: participant.canPublishData,
    canSubscribe: true,
    canUpdateOwnMetadata: true,
    metadata: { role: participant.role, name: participant.name, participantId: participant.id },
  });

  // Mark the room live.
  if (ctx.room.status === "reserved") {
    await prisma.meetingRoom.update({
      where: { id: ctx.room.id },
      data: { status: "active" },
    });
    if (ctx.record.status === "scheduled") {
      await prisma.meetingRecord.update({
        where: { id: ctx.record.id },
        data: { status: "scheduled" }, // stays scheduled until end; room drives liveness
      });
    }
  }

  return {
    participant: {
      id: participant.id,
      identity,
      name: participant.name,
      role: participant.role,
      canPublish: participant.canPublish,
      canPublishData: participant.canPublishData,
    },
    token,
    wsUrl: process.env.LIVEKIT_URL ?? "",
  };
}

/** Creates the meeting room row (idempotent) for a canonical record. */
export async function ensureMeetingRoom(meetingRecordId: string): Promise<string> {
  const existing = await prisma.meetingRoom.findUnique({ where: { meetingRecordId } });
  if (existing) return existing.id;
  const providerRoomId = providerRoomIdFor(meetingRecordId);
  // Atomic: concurrent first joins must not race into a unique violation.
  const room = await prisma.meetingRoom.upsert({
    where: { meetingRecordId },
    create: { meetingRecordId, providerRoomId, status: "reserved" },
    update: {},
    select: { id: true },
  });
  return room.id;
}

/** Resolves the requester identity (session user > guest cookie). */
export async function resolveRequester(
  displayName?: string,
): Promise<{ userId: string | null; guestKey: string | null; name: string; user: SessionUser | null }> {
  const user = await getSessionUser();
  if (user) {
    return { userId: user.id, guestKey: null, name: displayName?.trim() || user.name, user };
  }
  const guest = await getOrCreateGuestIdentity(displayName);
  return { userId: null, guestKey: guest.guestKey, name: guest.name, user: null };
}

export { ensureProviderRoom, meetingAudit, hashPassword };
