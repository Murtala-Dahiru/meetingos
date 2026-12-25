import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import { randomKey, verifyPassword } from "@/lib/server/crypto";
import { provenAddress } from "@/lib/server/address-proof";
import { prisma } from "@/lib/server/db";
import { getSessionUser, type SessionUser } from "@/lib/server/session";
import { getMembership, meetingAuthority } from "@/lib/server/tenant";
import { entryOf } from "./guest-access";
import {
  cleanGuestName,
  decodeGuestCookie,
  encodeGuestCookie,
  GUEST_COOKIE,
  newGuest,
  type GuestIdentity,
} from "./guest-identity";
import {
  identityOf,
  livekitConfigured,
  mediaUrl,
  meetingAudit,
  mintAccessToken,
  providerRoomIdFor,
  type PublishRights,
} from "./livekit";

/**
 * Meeting authorization — the single security boundary for meetings.
 *
 * Every join request resolves HERE, server-side, from database state:
 *   - who you are (session user or signed guest cookie),
 *   - what role you hold (host/cohost/participant/guest — DB only),
 *   - whether the room admits you (waiting room, passcode, lock, expiry).
 *
 * Nothing the browser sends (role, room, identity) is ever trusted.
 * Demo Mode flows through the same checks — it grants no bypasses.
 */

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

export type ParticipantRole = "host" | "cohost" | "participant" | "guest";

export function isHostRole(role: string): boolean {
  return role === "host" || role === "cohost";
}

/** Applies an "everyone" | "members" | "host-and-cohost" | "host-only" policy to a role. Members are all but guests. */
export function policyAllows(policy: string | undefined, role: string): boolean {
  if (policy === "members") return role !== "guest";
  if (policy === "host-only") return role === "host";
  if (policy === "host-and-cohost") return isHostRole(role);
  return true;
}

export function publishRights(
  participant: { canPublish: boolean; role: string },
  policy: { screenSharePolicy: string } | null,
): PublishRights {
  return { canPublish: participant.canPublish, canShareScreen: policyAllows(policy?.screenSharePolicy, participant.role) };
}

/* ─── Who is asking ───────────────────────────────────────────────────────── */

export interface Requester {
  userId: string | null;
  guestKey: string | null;
  name: string;
  user: SessionUser | null;
}

/** The guest behind this request, or null if there is no valid cookie. */
export async function readGuestIdentity(): Promise<GuestIdentity | null> {
  return decodeGuestCookie((await cookies()).get(GUEST_COOKIE)?.value);
}

/** Reads or issues the guest identity. A new name keeps the same identity. */
async function issueGuestIdentity(requestedName?: string): Promise<GuestIdentity> {
  const current = await readGuestIdentity();
  const guest = current
    ? { guestKey: current.guestKey, name: requestedName?.trim() ? cleanGuestName(requestedName) : current.name }
    : newGuest(requestedName);
  // Written each time, so that it lasts as long as what the link allows.
  (await cookies()).set(GUEST_COOKIE, encodeGuestCookie(guest), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 24 * 60 * 60,
  });
  return guest;
}

/** Session user, else the guest cookie. Never creates an identity. */
export async function resolveRequester(): Promise<Requester> {
  const user = await getSessionUser();
  if (user) return { userId: user.id, guestKey: null, name: user.name, user };
  const guest = await readGuestIdentity();
  return { userId: null, guestKey: guest?.guestKey ?? null, name: guest?.name ?? "Guest", user: null };
}

/** For joining: a visitor without an account gets a guest identity. */
export async function resolveJoiner(displayName?: string): Promise<Requester> {
  const user = await getSessionUser();
  // Members appear under their account name: a free-text one could be anybody's.
  if (user) return { userId: user.id, guestKey: null, name: user.name, user };
  const guest = await issueGuestIdentity(displayName);
  return { userId: null, guestKey: guest.guestKey, name: guest.name, user: null };
}

type Who = Pick<Requester, "userId" | "guestKey">;

/** Matches rows of this person; matches nothing for an unknown visitor. */
function rowsOf(who: Who): { userId: string } | { guestKey: string } {
  return who.userId ? { userId: who.userId } : { guestKey: who.guestKey ?? "-" };
}


/* ─── The meeting ─────────────────────────────────────────────────────────── */

const contextInclude = {
  room: true,
  accessPolicy: true,
  guestAccess: true,
} satisfies Prisma.MeetingRecordInclude;

export type MeetingContext = Prisma.MeetingRecordGetPayload<{ include: typeof contextInclude }>;

export async function loadMeetingContext(meetingRecordId: string): Promise<MeetingContext | null> {
  return prisma.meetingRecord.findUnique({ where: { id: meetingRecordId }, include: contextInclude });
}

/** Someone the organizer invited: by event guest list or by invitation. */
export async function isInvited(meetingRecordId: string, email: string | null | undefined): Promise<boolean> {
  // Exactly: compared without regard to capitals, _ and % would be wildcards and let strangers in.
  const match = await provenAddress(email);
  if (!match) return false;
  const record = await prisma.meetingRecord.findFirst({
    where: {
      id: meetingRecordId,
      OR: [
        { invitations: { some: { email: match, status: { in: ["pending", "accepted"] } } } },
        { calendarEvent: { deletedAt: null, participants: { some: { emailAddress: match } } } },
      ],
    },
    select: { id: true },
  });
  return record !== null;
}

/**
 * People with an account who may open a meeting by its id: its organization,
 * whoever was invited or has taken part, and the conversation it came from.
 * Everybody else needs a link, like a guest.
 */
export async function belongsTo(ctx: Pick<MeetingContext, "id" | "organizationId" | "chatConversationId">, user: { id: string; email: string }): Promise<boolean> {
  const [member, invited, seat, chat] = await Promise.all([
    getMembership(user.id, ctx.organizationId),
    isInvited(ctx.id, user.email),
    prisma.meetingParticipant.findFirst({ where: { meetingRoom: { meetingRecordId: ctx.id }, userId: user.id, joinedAt: { not: null } }, select: { id: true } }),
    ctx.chatConversationId ? prisma.chatMember.findFirst({ where: { conversationId: ctx.chatConversationId, userId: user.id }, select: { id: true } }) : null,
  ]);
  return Boolean(member || invited || seat || chat);
}

export interface RoomAccess {
  requester: Requester;
  /** The caller's seat in this meeting, unless the host removed them. */
  participant: Prisma.MeetingParticipantGetPayload<object> | null;
  authority: "organizer" | "org-admin" | null;
  isHost: boolean;
}

/**
 * What the caller is to an existing meeting. Used by every endpoint that
 * serves or changes something of the room, so removal takes effect everywhere.
 */
export async function getRoomAccess(record: MeetingContext, requester?: Requester): Promise<RoomAccess> {
  const who = requester ?? (await resolveRequester());
  const [authority, participant, entry] = await Promise.all([
    meetingAuthority(who.userId, record),
    record.room && (who.userId || who.guestKey)
      ? prisma.meetingParticipant.findFirst({ where: { meetingRoomId: record.room.id, removedAt: null, ...rowsOf(who) } })
      : null,
    who.userId ? null : entryOf(record.id, who),
  ]);
  return {
    requester: who,
    // A guest's seat is worth nothing once their link was taken back or ran out.
    participant: entry && !entry.open ? null : participant,
    authority,
    // A guest has no account to answer for host actions.
    isHost: authority !== null || (participant?.role === "cohost" && participant.userId !== null),
  };
}

/** The meeting and what the caller is to it, in as few steps as possible: for what is asked often. */
export async function meetingFor(id: string): Promise<{ ctx: MeetingContext; access: RoomAccess } | null> {
  const [ctx, requester] = await Promise.all([loadMeetingContext(id), resolveRequester()]);
  return ctx ? { ctx, access: await getRoomAccess(ctx, requester) } : null;
}

/* ─── Joining ─────────────────────────────────────────────────────────────── */

export type JoinDenyReason =
  | "not-found"
  | "link-required"
  | "invited-only"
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
}

const deny = (reason: JoinDenyReason): JoinDecision => ({ allowed: false, reason });
/** A dropped connection may come back this long without asking again. */
const RETURN_WINDOW_MS = 10 * 60_000;

/** Evaluates a join against the room policy. No token exists until this passes. */
export async function evaluateJoin(
  ctx: MeetingContext,
  requester: Requester,
  passcode: string | undefined,
  hasAuthority: boolean,
): Promise<JoinDecision> {
  if (!livekitConfigured()) return deny("not-configured");
  const [entry, belongs] = hasAuthority
    ? [null, true]
    : await Promise.all([entryOf(ctx.id, requester), requester.user ? belongsTo(ctx, requester.user) : false]);
  // Knowing a meeting's id is not enough, not even to hear that it was cancelled.
  if (!belongs && !entry?.open) return deny("link-required");
  if (ctx.status === "cancelled") return deny("cancelled");
  const room = ctx.room;
  if (!room || ctx.status === "completed" || room.status === "ended" || room.endedAt) return deny("ended");
  if (room.expiresAt && room.expiresAt < new Date()) return deny("expired");
  if (hasAuthority) return { allowed: true };

  const [admissions, seat, locked, invited] = await Promise.all([
    prisma.meetingAdmission.findMany({ where: { meetingRoomId: room.id, ...rowsOf(requester) } }),
    prisma.meetingParticipant.findFirst({ where: { meetingRoomId: room.id, ...rowsOf(requester) } }),
    isRoomLocked(room.id),
    isInvited(ctx.id, requester.user?.email),
  ]);
  if (seat?.removedAt || admissions.some((item) => item.state === "removed")) return deny("removed");
  if (admissions.some((item) => item.state === "denied")) return deny("denied");

  // Someone who was in this session and dropped out may come straight back.
  const returning =
    room.status === "active" && seat?.joinedAt && (!seat.leftAt || Date.now() - seat.leftAt.getTime() < RETURN_WINDOW_MS);
  if (returning) return { allowed: true };

  if (!belongs && entry?.stale) return deny("link-required");
  if (locked) return deny("locked");
  // Without a stored policy the careful defaults apply. The organization's rules stand above the host's.
  const policy = ctx.accessPolicy;
  const rules = await getOrgPolicy(ctx.organizationId);
  if (!requester.userId && (policy?.guestsAllowed === false || !rules.guestsInMeetings)) return deny("guests-disallowed");
  if (ctx.guestAccess?.invitedOnly && !invited && !entry?.personal) return deny("invited-only");
  if (policy?.passcodeHash && !invited) {
    if (!passcode) return deny("passcode-required");
    if (!verifyPassword(passcode, policy.passcodeHash)) return deny("passcode-invalid");
  }
  // A personal link can be passed on, so with it a host still looks who comes.
  if (((policy?.waitingRoomEnabled ?? true) || rules.requireWaitingRoom || (entry?.personal && ctx.guestAccess?.invitedOnly)) && !invited && !admissions.some((item) => item.state === "admitted")) {
    return deny("waiting-room");
  }
  return { allowed: true };
}

/** Locked by the host, and not unlocked since. */
export async function isRoomLocked(meetingRoomId: string): Promise<boolean> {
  const last = await prisma.meetingAuditEvent.findFirst({
    where: { meetingRoomId, action: { in: ["room.lock", "room.unlock"] }, outcome: "success" },
    orderBy: { createdAt: "desc" },
    select: { action: true },
  });
  return last?.action === "room.lock";
}

/** A host keeps a transcript, and hasn't stopped since the meeting was last opened. */
export async function isTranscribed(meetingRoomId: string): Promise<boolean> {
  const last = await prisma.meetingAuditEvent.findFirst({
    where: { meetingRoomId, action: { in: ["transcript.start", "transcript.stop"] }, outcome: "success" },
    orderBy: { createdAt: "desc" },
    select: { action: true },
  });
  return last?.action === "transcript.start";
}

export interface AdmitResult {
  participant: { id: string; identity: string; name: string; role: string; canShareScreen: boolean };
  token: string;
  wsUrl: string;
}

/** The place this person already had in the meeting, if any. */
export const findSeat = (meetingRoomId: string, requester: Requester) => prisma.meetingParticipant.findFirst({ where: { meetingRoomId, ...rowsOf(requester) } });
type Seat = Awaited<ReturnType<typeof findSeat>>;

export function roleFor(requester: Requester, hasAuthority: boolean, seat: Seat): ParticipantRole {
  if (hasAuthority) return "host";
  if (!requester.userId) return "guest";
  return seat?.role === "cohost" ? "cohost" : "participant";
}

/**
 * Seats someone evaluateJoin allowed: participant row, attendance session,
 * scoped token. Rejoining keeps the same participant and refreshes the role.
 */
export async function admitToRoom(ctx: MeetingContext, requester: Requester, hasAuthority: boolean, known?: Seat): Promise<AdmitResult> {
  const room = ctx.room;
  if (!room) throw new Error("room missing");
  const now = new Date();
  const seat = known === undefined ? await findSeat(room.id, requester) : known;
  const role = roleFor(requester, hasAuthority, seat);
  const data = { name: requester.name, role, joinedAt: seat?.joinedAt ?? now, leftAt: null, removedAt: null };
  const participant = seat
    ? await prisma.meetingParticipant.update({ where: { id: seat.id }, data })
    : await prisma.meetingParticipant.create({
        data: { ...data, meetingRoomId: room.id, userId: requester.userId, guestKey: requester.guestKey },
      });

  const identity = identityOf(participant.id);
  const rights = publishRights(participant, ctx.accessPolicy);
  const minting = mintAccessToken({
    ...rights,
    room: room.providerRoomId,
    identity,
    name: participant.name,
    metadata: { role, name: participant.name, participantId: participant.id },
  });

  const [token, opened] = await Promise.all([
    minting,
    prisma.meetingRoom.updateMany({ where: { id: room.id, status: "reserved" }, data: { status: "active", endedAt: null } }),
    // Only sessions from before this one, so the order of the two doesn't matter.
    prisma.meetingSession.updateMany({
      where: { participantId: participant.id, leftAt: null, joinedAt: { lt: now } },
      data: { leftAt: now, state: "left", disconnectReason: "replaced" },
    }),
    prisma.meetingSession.create({
      data: { meetingRoomId: room.id, participantId: participant.id, state: "connected", joinedAt: now, identity: `${identity}:${randomKey(8)}` },
    }),
  ]);
  if (opened.count > 0 && ctx.accessPolicy?.lockAtStart) {
    await meetingAudit(room.id, null, "room.lock", "success", { reason: "lock-at-start" });
  }

  return {
    participant: { id: participant.id, identity, name: participant.name, role, canShareScreen: rights.canPublish && rights.canShareScreen },
    token,
    wsUrl: mediaUrl(),
  };
}

/** Creates the meeting room row (idempotent) for a canonical record. */
export async function ensureMeetingRoom(meetingRecordId: string): Promise<string> {
  const room = await prisma.meetingRoom.upsert({
    where: { meetingRecordId },
    create: { meetingRecordId, providerRoomId: providerRoomIdFor(meetingRecordId), status: "reserved" },
    update: {},
    select: { id: true },
  });
  return room.id;
}

export { rowsOf };
