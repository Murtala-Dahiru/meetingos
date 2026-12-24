import { isMuted, RING_SECONDS, type CallMedia, type CallSeat, type CallStatus, type CallView, type ConversationKind, type MessageMeta } from "@/lib/communicate/model";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { closeProviderRoom, livekitConfigured, mediaUrl, mintAccessToken, muteMicrophone, openProviderRooms, removeProviderParticipant, roomClient } from "@/lib/server/meetings/livekit";
import { done, fail, isUniqueViolation, loadAccess, NO_CONVERSATION, seatsOf, type Access, type Result, type Viewer } from "./access";
import { later, publish } from "./events";
import { announce, appendSystem, hrefOf } from "./messages";
import { notify, settleNotices } from "./notify";

/**
 * Spontaneous calls. They use the same media server as meetings, in rooms of
 * their own, and leave one entry in the conversation. They never appear among
 * meetings: a call becomes one only when somebody turns it into one.
 *
 * The database decides whether a call runs. Ringing that nobody answers ends
 * after RING_SECONDS, noticed by whoever asks next or by the scheduler.
 *
 * A lost connection or a reloaded page is not a goodbye: the seat stays
 * "joined" with `leftAt` saying since when, and is given up after AWAY_SECONDS.
 */

const roomOf = (callId: string) => `call_${callId.replace(/[^A-Za-z0-9]/g, "")}`;
export const callIdentity = (seatId: string) => `c_${seatId}`;
export const seatIdOf = (identity: string) => (identity.startsWith("c_") ? identity.slice(2) : null);
/** Only to connect. */
const TOKEN_SECONDS = 120;
/** How long somebody may be gone before the call goes on without them. */
export const AWAY_SECONDS = 25;
const NO_CALL = fail("not-found", "This call has ended.");

interface SeatOfCall {
  id: string;
  userId: string;
  status: string;
  createdAt: Date;
  leftAt: Date | null;
  user: { name: string };
}
interface CallRow {
  id: string;
  conversationId: string;
  startedById: string | null;
  startedByName: string;
  media: string;
  status: string;
  providerRoomId: string;
  activeKey: string | null;
  messageId: string | null;
  meetingRecordId: string | null;
  createdAt: Date;
  answeredAt: Date | null;
  endedAt: Date | null;
  conversation: { kind: string; name: string };
  participants: SeatOfCall[];
}

/** Everything about calls in one question to the database: people wait for these while it rings. */
async function loadCalls(where: Prisma.Sql, order: Prisma.Sql = Prisma.sql`k."createdAt"`, limit = 100): Promise<CallRow[]> {
  type Raw = Omit<CallRow, "participants" | "conversation"> & { kind: string; name: string; seats: (Omit<SeatOfCall, "user" | "createdAt" | "leftAt"> & { name: string; createdAt: number; leftAt: number | null })[] | null };
  const rows = await prisma.$queryRaw<Raw[]>`
    SELECT k."id", k."conversationId", k."startedById", k."startedByName", k."media", k."status", k."providerRoomId", k."activeKey", k."messageId", k."meetingRecordId", k."createdAt", k."answeredAt", k."endedAt",
      c."kind", c."name",
      (SELECT jsonb_agg(jsonb_build_object('id', p."id", 'userId', p."userId", 'status', p."status", 'name', u."name", 'createdAt', extract(epoch FROM p."createdAt") * 1000, 'leftAt', extract(epoch FROM p."leftAt") * 1000) ORDER BY p."createdAt", p."id")
        FROM "ChatCallParticipant" p JOIN "User" u ON u."id" = p."userId" WHERE p."callId" = k."id") AS "seats"
    FROM "ChatCall" k JOIN "ChatConversation" c ON c."id" = k."conversationId"
    WHERE ${where} ORDER BY ${order} LIMIT ${limit}`;
  return rows.map(({ kind, name, seats, ...call }) => ({
    ...call,
    conversation: { kind, name },
    participants: (seats ?? []).map(({ name: person, createdAt, leftAt, ...seat }) => ({ ...seat, user: { name: person }, createdAt: new Date(createdAt), leftAt: leftAt === null ? null : new Date(leftAt) })),
  }));
}
const load = async (id: string): Promise<CallRow | null> => (await loadCalls(Prisma.sql`k."id" = ${id}`))[0] ?? null;

/** Something ran out of time and nobody has noticed yet. */
function overdue(call: CallRow, now = Date.now()): boolean {
  const rang = (at: Date) => now - at.getTime() > RING_SECONDS * 1000;
  if (call.status === "ringing" && rang(call.createdAt)) return true;
  if (call.activeKey === null) return false;
  return call.participants.some((seat) => (seat.status === "ringing" && rang(seat.createdAt)) || (seat.status === "joined" && seat.leftAt !== null && now - seat.leftAt.getTime() > AWAY_SECONDS * 1000));
}
/** The call as it stands, after whatever ran out has been settled. */
async function current(id: string): Promise<CallRow | null> {
  const call = await load(id);
  if (!call || !overdue(call)) return call;
  await settleRinging({ id });
  await settleAway({ id }, new Date());
  return load(id);
}

const mayHost = (call: Pick<CallRow, "startedById">, access: Pick<Access, "kind" | "can" | "seat"> | null, viewerId: string) => Boolean(access?.seat) && access!.kind !== "direct" && (call.startedById === viewerId || access!.can.manage);

function view(call: CallRow, viewerId: string, host = false): CallView {
  const others = call.participants.filter((seat) => seat.userId !== viewerId).map((seat) => seat.user.name);
  return {
    id: call.id,
    conversationId: call.conversationId,
    kind: call.conversation.kind as ConversationKind,
    host,
    title: call.conversation.kind === "channel" ? `#${call.conversation.name}` : call.conversation.name || others.slice(0, 3).join(", ") || call.startedByName,
    media: call.media as CallMedia,
    status: call.status as CallStatus,
    startedById: call.startedById,
    startedByName: call.startedByName,
    createdAt: call.createdAt.toISOString(),
    answeredAt: call.answeredAt?.toISOString() ?? null,
    endedAt: call.endedAt?.toISOString() ?? null,
    meetingRecordId: call.meetingRecordId,
    participants: call.participants.map((seat) => ({ id: seat.id, userId: seat.userId, name: seat.user.name, status: seat.status as CallSeat["status"], away: seat.status === "joined" && seat.leftAt !== null })),
  };
}

export interface CallTicket {
  call: CallView;
  url: string;
  token: string;
  identity: string;
}

async function ticket(call: CallRow, viewer: Viewer, access: Access): Promise<Result<CallTicket>> {
  const seat = call.participants.find((row) => row.userId === viewer.id)!;
  const identity = callIdentity(seat.id);
  const token = await mintAccessToken({ room: call.providerRoomId, identity, name: viewer.name, canPublish: true, canShareScreen: true, metadata: { userId: viewer.id } }, TOKEN_SECONDS);
  return done({ call: view(call, viewer.id, mayHost(call, access, viewer.id)), url: mediaUrl(), token, identity });
}

async function openRoom(providerRoomId: string): Promise<boolean> {
  try {
    await roomClient().createRoom({ name: providerRoomId, emptyTimeout: 2 * 60, departureTimeout: 30 });
    return true;
  } catch (error) {
    console.error("[communicate] media server", error instanceof Error ? error.message : error);
    return false;
  }
}

/** Starts a call, or joins the one that is running. */
export async function startCall(viewer: Viewer, conversationId: string, media: CallMedia): Promise<Result<CallTicket>> {
  const [access, seats, found] = await Promise.all([loadAccess(viewer.id, conversationId), seatsOf(conversationId), loadCalls(Prisma.sql`k."activeKey" = ${conversationId}`)]);
  if (!access) return NO_CONVERSATION;
  if (!access.can.call) return fail("forbidden", access.seat ? "This conversation is archived." : "Join this channel to call.");
  if (!livekitConfigured()) return fail("unavailable", "Calls aren't set up yet. A media server has to be connected first.");
  let running = found[0] ?? null;
  if (running && overdue(running)) running = await current(running.id);
  if (running?.activeKey) return joinCall(viewer, running.id);

  const others = seats.filter((seat) => seat.userId !== viewer.id);
  if (others.length === 0) return fail("invalid", "There is nobody else here to call.");
  // A channel is not rung: people see that a call is running and join.
  const rung = access.kind === "channel" ? [] : others;
  const now = new Date();
  const id = crypto.randomUUID();
  const call: CallRow = {
    id, conversationId, startedById: viewer.id, startedByName: viewer.name, media, providerRoomId: roomOf(id), activeKey: conversationId, messageId: null, meetingRecordId: null,
    status: access.kind === "channel" ? "active" : "ringing", createdAt: now, answeredAt: access.kind === "channel" ? now : null, endedAt: null,
    conversation: { kind: access.kind, name: access.name },
    participants: [{ userId: viewer.id, name: viewer.name, status: "joined" }, ...rung.map((seat) => ({ userId: seat.userId, name: seat.name, status: "ringing" }))].map(({ name, ...seat }) => ({ ...seat, id: crypto.randomUUID(), createdAt: now, leftAt: null, user: { name } })),
  };
  const [opened, written] = await Promise.all([openRoom(call.providerRoomId), writeCall(call).catch((error: unknown) => (isUniqueViolation(error) ? ("taken" as const) : Promise.reject(error)))]);
  if (written === "taken") {
    // Both pressed "call" at the same moment: one call, both in it.
    later(() => closeProviderRoom(call.providerRoomId));
    const other = await prisma.chatCall.findUnique({ where: { activeKey: conversationId }, select: { id: true } });
    return other ? joinCall(viewer, other.id) : fail("conflict", "Somebody else is starting a call. Try again.");
  }
  if (!opened) {
    // Nobody has heard of it yet.
    await prisma.chatCall.delete({ where: { id } });
    return fail("unavailable", "The media server can't be reached. Try again in a moment.");
  }
  // It rings first. The entry in the conversation can wait a moment.
  publish(seats.map((seat) => seat.userId), { k: "call", id, c: conversationId });
  later(() => writeEntry(call, viewer));
  if (rung.length > 0) {
    later(async () => {
      const quiet = new Set((await prisma.chatProfile.findMany({ where: { userId: { in: rung.map((seat) => seat.userId) }, notifyCalls: false }, select: { userId: true } })).map((row) => row.userId));
      await notify(rung.filter((seat) => !isMuted(seat) && !quiet.has(seat.userId)).map((seat) => ({ userId: seat.userId, kind: "call" as const, title: `${viewer.name} is calling${access.kind === "group" ? ` ${access.name || "your group"}` : ""}`, body: media === "video" ? "Video call" : "Audio call", href: hrefOf(conversationId), dedupeKey: `call:${id}`, sourceId: conversationId, sourceItemId: id })));
    });
  }
  return ticket(call, viewer, access);
}

/** The call and its seats, all or nothing. */
async function writeCall(call: CallRow): Promise<void> {
  await prisma.$executeRaw`
    WITH k AS (
      INSERT INTO "ChatCall" ("id", "conversationId", "startedById", "startedByName", "media", "status", "providerRoomId", "activeKey", "createdAt", "answeredAt")
      VALUES (${call.id}, ${call.conversationId}, ${call.startedById}, ${call.startedByName}, ${call.media}, ${call.status}, ${call.providerRoomId}, ${call.activeKey}, ${call.createdAt}, ${call.answeredAt})
      RETURNING "id"
    )
    INSERT INTO "ChatCallParticipant" ("id", "callId", "userId", "status", "createdAt", "joinedAt")
    SELECT v."id", k."id", v."userId", v."status", ${call.createdAt}, CASE WHEN v."status" = 'joined' THEN ${call.createdAt}::timestamp(3) END
    FROM k, (VALUES ${Prisma.join(call.participants.map((seat) => Prisma.sql`(${seat.id}, ${seat.userId}, ${seat.status})`))}) AS v("id", "userId", "status")`;
}

/** The line in the conversation. The call may be over before it is written: then it says so at once. */
async function writeEntry(call: CallRow, viewer: Viewer): Promise<void> {
  const messageId = await appendSystem(call.conversationId, viewer, { callId: call.id, media: call.media as CallMedia, status: "active" }, "call");
  if (!messageId) return;
  const now = await prisma.chatCall.update({ where: { id: call.id }, data: { messageId } });
  if (now.activeKey === null) await closeEntry(now);
}

async function closeEntry(call: Pick<CallRow, "id" | "conversationId" | "messageId" | "media" | "status" | "answeredAt" | "endedAt">): Promise<void> {
  if (!call.messageId) return;
  const durationSeconds = call.answeredAt && call.endedAt ? Math.max(0, Math.round((call.endedAt.getTime() - call.answeredAt.getTime()) / 1000)) : 0;
  const meta: MessageMeta = { callId: call.id, media: call.media as CallMedia, status: call.status as CallStatus, durationSeconds };
  const rows = await prisma.$queryRaw<{ revision: number }[]>`
    WITH conv AS (UPDATE "ChatConversation" SET "revision" = "revision" + 1 WHERE "id" = ${call.conversationId} RETURNING "revision")
    UPDATE "ChatMessage" m SET "metaJson" = ${JSON.stringify(meta)}, "revision" = conv."revision" FROM conv WHERE m."id" = ${call.messageId} RETURNING m."revision"`;
  if (rows[0]) later(() => announce(call.conversationId, rows[0]!.revision));
}

export async function joinCall(viewer: Viewer, callId: string): Promise<Result<CallTicket>> {
  const call = await current(callId);
  if (!call || call.activeKey === null) return NO_CALL;
  const [access, open] = await Promise.all([loadAccess(viewer.id, call.conversationId), livekitConfigured() ? openRoom(call.providerRoomId) : false]);
  if (!access?.can.call) return NO_CALL;
  const REMOVED = fail("forbidden", "You were removed from this call.");
  // Until somebody who may do so rings them again.
  if (call.participants.some((row) => row.userId === viewer.id && row.status === "removed")) return REMOVED;
  if (!open) return fail("unavailable", "The media server can't be reached. Try again in a moment.");
  const now = new Date();
  const answered = call.startedById !== viewer.id;
  // Both or neither, and only while the call runs.
  const rows = await prisma.$queryRaw<{ status: string; answeredAt: Date | null; seatId: string | null }[]>`
    WITH k AS (
      UPDATE "ChatCall" SET "status" = CASE WHEN ${answered} THEN 'active' ELSE "status" END, "answeredAt" = CASE WHEN ${answered} THEN COALESCE("answeredAt", ${now}) ELSE "answeredAt" END
      WHERE "id" = ${callId} AND "activeKey" IS NOT NULL RETURNING "id", "status", "answeredAt"
    ), s AS (
      INSERT INTO "ChatCallParticipant" ("id", "callId", "userId", "status", "joinedAt", "createdAt") SELECT ${crypto.randomUUID()}, k."id", ${viewer.id}, 'joined', ${now}, ${now} FROM k
      ON CONFLICT ("callId", "userId") DO UPDATE SET "status" = 'joined', "joinedAt" = excluded."joinedAt", "leftAt" = NULL WHERE "ChatCallParticipant"."status" <> 'removed'
      RETURNING "id"
    )
    SELECT k."status", k."answeredAt", s."id" AS "seatId" FROM k LEFT JOIN s ON true`;
  const row = rows[0];
  if (!row) return NO_CALL;
  if (!row.seatId) return REMOVED;
  later(() => settleNotices(viewer.id, { sourceId: call.conversationId, sourceItemId: callId }));
  later(() => tellCall(callId, call.conversationId));
  const seat: SeatOfCall = { id: row.seatId, userId: viewer.id, status: "joined", createdAt: now, leftAt: null, user: { name: viewer.name } };
  const participants = call.participants.some((person) => person.id === seat.id) ? call.participants.map((person) => (person.id === seat.id ? { ...seat, createdAt: person.createdAt } : person)) : [...call.participants, seat];
  return ticket({ ...call, status: row.status, answeredAt: row.answeredAt, participants }, viewer, access);
}

/** Says no to a ringing call. In a direct conversation that ends it. */
export async function declineCall(viewer: Viewer, callId: string): Promise<Result> {
  const call = await load(callId);
  const seat = call?.participants.find((row) => row.userId === viewer.id);
  if (!call || !seat) return NO_CALL;
  await prisma.chatCallParticipant.updateMany({ where: { id: seat.id, status: "ringing" }, data: { status: "declined" } });
  later(() => settleNotices(viewer.id, { sourceId: call.conversationId, sourceItemId: callId }));
  const waiting = call.participants.some((row) => row.userId !== viewer.id && row.userId !== call.startedById && row.status === "ringing");
  if (call.status === "ringing" && !waiting) await finish(callId, "declined");
  else await tellCall(callId, call.conversationId);
  return done(undefined);
}

export async function leaveCall(viewer: Viewer, callId: string): Promise<Result> {
  const call = await load(callId);
  const seat = call?.participants.find((row) => row.userId === viewer.id);
  if (!call || !seat) return NO_CALL;
  await seatLeft(call, seat.id);
  later(() => removeProviderParticipant(call.providerRoomId, callIdentity(seat.id)).catch(() => undefined));
  return done(undefined);
}

/** The page is closing or reloading: they may be back in a moment. */
export async function awayFromCall(viewer: Viewer, callId: string): Promise<Result> {
  const call = await load(callId);
  const seat = call?.participants.find((row) => row.userId === viewer.id);
  if (!call || !seat) return NO_CALL;
  await seatAway(call, seat.id);
  return done(undefined);
}

async function seatAway(call: CallRow, seatId: string): Promise<void> {
  // Nobody should go on ringing for a caller who has gone.
  if (call.status === "ringing") return seatLeft(call, seatId);
  const { count } = await prisma.chatCallParticipant.updateMany({ where: { id: seatId, status: "joined", leftAt: null }, data: { leftAt: new Date() } });
  if (count > 0 && call.activeKey !== null) await tellCall(call.id, call.conversationId);
}

/** Gives up the seats of those who didn't come back. */
async function settleAway(where: { id?: string }, now: Date): Promise<void> {
  const late = await prisma.chatCallParticipant.findMany({ where: { status: "joined", leftAt: { lt: new Date(now.getTime() - AWAY_SECONDS * 1000) }, call: { ...where, activeKey: { not: null } } }, select: { id: true, callId: true }, take: 100 });
  for (const seat of late) {
    const call = await load(seat.callId);
    if (call) await seatLeft(call, seat.id, now);
  }
}

/* ── What the person who started it, or an admin, may do ─────────────────── */

async function hosted(viewer: Viewer, callId: string, userId: string): Promise<{ call: CallRow; seat: CallRow["participants"][number] | undefined } | Extract<Result, { ok: false }>> {
  const call = await load(callId);
  const access = call && (await loadAccess(viewer.id, call.conversationId));
  if (!call || !access?.seat || call.activeKey === null) return NO_CALL;
  if (!mayHost(call, access, viewer.id) || userId === viewer.id) return fail("forbidden", "Only the person who started the call, or an admin, can do that.");
  return { call, seat: call.participants.find((row) => row.userId === userId) };
}

/** Off only: nobody can switch on somebody else's microphone. */
export async function mutePerson(viewer: Viewer, callId: string, userId: string): Promise<Result> {
  const found = await hosted(viewer, callId, userId);
  if ("ok" in found) return found;
  if (found.seat?.status !== "joined") return fail("not-found", "They are no longer in this call.");
  try {
    await muteMicrophone(found.call.providerRoomId, callIdentity(found.seat.id));
  } catch {
    return fail("unavailable", "Their microphone couldn't be muted. Try again.");
  }
  return done(undefined);
}

export async function removePerson(viewer: Viewer, callId: string, userId: string): Promise<Result> {
  const found = await hosted(viewer, callId, userId);
  if ("ok" in found) return found;
  const { call, seat } = found;
  if (!seat || !["joined", "ringing"].includes(seat.status)) return fail("not-found", "They are no longer in this call.");
  await prisma.chatCallParticipant.update({ where: { id: seat.id }, data: { status: "removed", leftAt: new Date() } });
  // Not later: whoever was put out must not go on listening.
  await removeProviderParticipant(call.providerRoomId, callIdentity(seat.id)).catch(() => undefined);
  await tellCall(call.id, call.conversationId);
  return done(undefined);
}

/** Rings one member of the conversation, for the first time or once more. */
export async function ringPerson(viewer: Viewer, callId: string, userId: string): Promise<Result> {
  const found = await hosted(viewer, callId, userId);
  if ("ok" in found) return found;
  const { call, seat } = found;
  const member = (await seatsOf(call.conversationId)).find((row) => row.userId === userId);
  if (!member) return fail("not-found", "They are not in this conversation.");
  if (seat?.status === "joined" || seat?.status === "ringing") return done(undefined);
  // `createdAt` is when the ringing began.
  const createdAt = new Date();
  await prisma.chatCallParticipant.upsert({ where: { callId_userId: { callId, userId } }, create: { callId, userId, createdAt }, update: { status: "ringing", createdAt, joinedAt: null, leftAt: null } });
  later(async () => {
    const quiet = await prisma.chatProfile.findFirst({ where: { userId, notifyCalls: false }, select: { userId: true } });
    if (!quiet && !isMuted(member)) await notify([{ userId, kind: "call", title: `${viewer.name} is calling ${view(call, userId).title}`, body: call.media === "video" ? "Video call" : "Audio call", href: hrefOf(call.conversationId), dedupeKey: `call:${callId}`, sourceId: call.conversationId, sourceItemId: callId }]);
  });
  await tellCall(callId, call.conversationId);
  return done(undefined);
}

async function seatLeft(call: CallRow, seatId: string, now = new Date()): Promise<void> {
  await prisma.chatCallParticipant.updateMany({ where: { id: seatId, status: "joined" }, data: { status: "left", leftAt: now } });
  if (call.activeKey === null) return;
  if (call.status === "ringing" && call.participants.some((row) => row.id === seatId && row.userId === call.startedById)) return finish(call.id, "cancelled");
  const inside = await prisma.chatCallParticipant.count({ where: { callId: call.id, status: "joined" } });
  // One person left in a conversation of two isn't a call anymore.
  if (inside === 0 || (inside === 1 && call.conversation.kind === "direct" && call.status === "active")) await finish(call.id, "ended", now);
  else await tellCall(call.id, call.conversationId);
}

/** Ends it for everybody: whoever started it, or an admin of the conversation. */
export async function endCall(viewer: Viewer, callId: string): Promise<Result> {
  const call = await load(callId);
  const access = call && (await loadAccess(viewer.id, call.conversationId));
  if (!call || !access?.seat) return NO_CALL;
  if (call.startedById !== viewer.id && !access.can.manage && access.kind !== "direct") return fail("forbidden", "Only the person who started the call, or an admin, can end it for everybody.");
  await finish(callId, call.status === "ringing" ? "cancelled" : "ended");
  return done(undefined);
}

async function finish(callId: string, status: Extract<CallStatus, "ended" | "missed" | "declined" | "cancelled">, now = new Date()): Promise<void> {
  // Whoever changes the row does the rest, once. The entry may not be written yet: whoever writes it looks again.
  // "missed" are those it rang for: the inner question sees the seats as they were.
  const rows = await prisma.$queryRaw<(Pick<CallRow, "id" | "conversationId" | "messageId" | "media" | "status" | "answeredAt" | "endedAt" | "providerRoomId" | "startedByName"> & { missed: string[] })[]>`
    WITH k AS (
      UPDATE "ChatCall" SET "status" = ${status}, "activeKey" = NULL, "endedAt" = ${now} WHERE "id" = ${callId} AND "activeKey" IS NOT NULL
      RETURNING "id", "conversationId", "messageId", "media", "status", "answeredAt", "endedAt", "providerRoomId", "startedById", "startedByName"
    ), p AS (
      UPDATE "ChatCallParticipant" x SET "leftAt" = CASE WHEN x."status" = 'joined' THEN ${now} ELSE x."leftAt" END, "status" = CASE WHEN x."status" = 'joined' THEN 'left' ELSE 'missed' END
      FROM k WHERE x."callId" = k."id" AND x."status" IN ('ringing', 'joined')
    )
    SELECT k.*, ARRAY(SELECT m."userId" FROM "ChatCallParticipant" m WHERE m."callId" = k."id" AND m."status" IN ('missed', 'ringing') AND m."userId" IS DISTINCT FROM k."startedById") AS "missed" FROM k`;
  const call = rows[0];
  if (!call) return;
  // First everybody's screen, then the paperwork.
  await tellCall(callId, call.conversationId);
  later(() => closeEntry(call));
  later(async () => {
    await closeProviderRoom(call.providerRoomId);
    // The ringing entry becomes "missed" for those who didn't answer.
    const notices = await prisma.notification.findMany({ where: { dedupeKey: `call:${callId}`, userId: { in: call.missed }, readAt: null }, select: { userId: true } });
    await notify(notices.map((row) => ({ userId: row.userId, kind: "call" as const, title: `Missed call from ${call.startedByName}`, body: call.media === "video" ? "Video call" : "Audio call", href: hrefOf(call.conversationId), dedupeKey: `call:${callId}`, sourceId: call.conversationId, sourceItemId: callId })));
  });
}

async function tellCall(callId: string, conversationId: string): Promise<void> {
  publish((await seatsOf(conversationId)).map((seat) => seat.userId), { k: "call", id: callId, c: conversationId });
}

export async function getCall(viewer: Viewer, callId: string): Promise<Result<CallView>> {
  const call = await current(callId);
  const access = call && (await loadAccess(viewer.id, call.conversationId));
  if (!call || !access?.seat) return NO_CALL;
  return done(view(call, viewer.id, mayHost(call, access, viewer.id)));
}

/** Calls ringing for this person right now: asked for when a window opens. */
export async function ringingFor(viewer: Viewer): Promise<CallView[]> {
  const since = new Date(Date.now() - RING_SECONDS * 1000);
  // Nobody has answered: then the call itself must be young. In a running one, only this person's ringing counts.
  const rows = await loadCalls(Prisma.sql`(k."status" = 'active' OR (k."status" = 'ringing' AND k."createdAt" > ${since})) AND EXISTS (SELECT 1 FROM "ChatCallParticipant" r WHERE r."callId" = k."id" AND r."userId" = ${viewer.id} AND r."status" = 'ringing' AND r."createdAt" > ${since})`, undefined, 5);
  const open = await Promise.all(rows.map((call) => loadAccess(viewer.id, call.conversationId)));
  return rows.filter((_, index) => open[index]?.seat).map((call) => view(call, viewer.id));
}

export async function callHistory(viewer: Viewer, before?: Date): Promise<Result<{ calls: CallView[]; hasMore: boolean }>> {
  const rows = await loadCalls(
    Prisma.sql`EXISTS (SELECT 1 FROM "ChatCallParticipant" r WHERE r."callId" = k."id" AND r."userId" = ${viewer.id}) AND EXISTS (SELECT 1 FROM "ChatMember" h WHERE h."conversationId" = k."conversationId" AND h."userId" = ${viewer.id}) ${before ? Prisma.sql`AND k."createdAt" < ${before}` : Prisma.empty}`,
    Prisma.sql`k."createdAt" DESC`,
    31,
  );
  return done({ calls: rows.slice(0, 30).map((call) => view(call, viewer.id)), hasMore: rows.length > 30 });
}

/** Nobody answered in time. */
export async function settleRinging(where: { conversationId?: string; id?: string } = {}, now = new Date()): Promise<number> {
  const late = await prisma.chatCall.findMany({ where: { ...where, status: "ringing", createdAt: { lt: new Date(now.getTime() - RING_SECONDS * 1000) } }, select: { id: true }, take: 100 });
  for (const call of late) await finish(call.id, "missed", now);
  // Others are already talking, and this person didn't pick up.
  const seats = { status: "ringing", createdAt: { lt: new Date(now.getTime() - RING_SECONDS * 1000) }, call: { ...where, status: "active" } };
  const quiet = await prisma.chatCallParticipant.findMany({ where: seats, select: { id: true, callId: true, call: { select: { conversationId: true } } }, take: 100 });
  if (quiet.length > 0) {
    await prisma.chatCallParticipant.updateMany({ where: { id: { in: quiet.map((seat) => seat.id) }, status: "ringing" }, data: { status: "missed" } });
    for (const [callId, conversationId] of new Map(quiet.map((seat) => [seat.callId, seat.call.conversationId]))) await tellCall(callId, conversationId);
  }
  return late.length;
}

/** Calls whose room the media server closed without telling us. */
export async function reconcileCalls(now = new Date()): Promise<number> {
  await settleRinging({}, now);
  await settleAway({}, now);
  const rows = await prisma.chatCall.findMany({ where: { status: "active", createdAt: { lt: new Date(now.getTime() - 3 * 60_000) } }, select: { id: true, providerRoomId: true }, take: 100 });
  const open = await openProviderRooms(rows.map((call) => call.providerRoomId));
  if (!open) return 0;
  const gone = rows.filter((call) => !open.has(call.providerRoomId));
  for (const call of gone) await finish(call.id, "ended", now);
  return gone.length;
}

/** The media server reports. Rooms of calls start with "call_". */
export async function callRoomClosed(providerRoomId: string): Promise<void> {
  const call = await prisma.chatCall.findUnique({ where: { providerRoomId }, select: { id: true, status: true } });
  if (call) await finish(call.id, call.status === "ringing" ? "cancelled" : "ended");
}
/** A permit lasts minutes, access may end sooner: whoever may not be there is put out. */
export async function callSeatConnected(seatId: string): Promise<void> {
  const seat = await prisma.chatCallParticipant.findUnique({ where: { id: seatId }, include: { call: { select: { conversationId: true, activeKey: true, providerRoomId: true } } } });
  if (!seat) return;
  const allowed = seat.call.activeKey !== null && seat.status !== "removed" && (await loadAccess(seat.userId, seat.call.conversationId))?.can.call === true;
  if (!allowed) return void (await removeProviderParticipant(seat.call.providerRoomId, callIdentity(seatId)).catch(() => undefined));
  // Back after the connection dropped.
  if (seat.status === "left" || (seat.status === "joined" && seat.leftAt)) {
    await prisma.chatCallParticipant.update({ where: { id: seatId }, data: { status: "joined", leftAt: null } });
    await tellCall(seat.callId, seat.call.conversationId);
  }
}
export async function callSeatLeft(seatId: string): Promise<void> {
  const seat = await prisma.chatCallParticipant.findUnique({ where: { id: seatId }, select: { callId: true } });
  const call = seat && (await load(seat.callId));
  if (call) await seatAway(call, seatId);
}

/** Without a person: ends the calls. With one: takes only that person out. */
export async function closeCallsFor(conversationId: string | string[], userId?: string): Promise<void> {
  const ids = Array.isArray(conversationId) ? conversationId : [conversationId];
  const running = ids.length ? await loadCalls(Prisma.sql`k."activeKey" = ANY(${ids}::text[])`, undefined, 1000) : [];
  for (const call of running) {
    if (!userId) {
      await finish(call.id, call.status === "ringing" ? "cancelled" : "ended");
      continue;
    }
    const seat = call.participants.find((row) => row.userId === userId);
    if (!seat) continue;
    await prisma.chatCallParticipant.updateMany({ where: { id: seat.id, status: "ringing" }, data: { status: "missed" } });
    await seatLeft(call, seat.id);
    // Not later: somebody without access must not go on listening.
    await removeProviderParticipant(call.providerRoomId, callIdentity(seat.id)).catch(() => undefined);
  }
}

