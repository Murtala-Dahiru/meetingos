import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { mentionedIds, mentionsEveryone } from "@/lib/communicate/format";
import {
  isMuted,
  MAX_FILES_PER_MESSAGE,
  MAX_MESSAGE_CHARS,
  PAGE_SIZE,
  SMALL_CONVERSATION,
  type ChangesPage,
  type MessageKind,
  type MessageMeta,
  type MessagePage,
  type MessageView,
} from "@/lib/communicate/model";
import { prisma } from "@/lib/server/db";
import { done, fail, isGuardRefusal, isUniqueViolation, loadAccess, NO_CONVERSATION, seatsOf, TX, type Access, type Result, type SeatRow, type Viewer } from "./access";
import { later, publish } from "./events";
import { notify, settleNotices, withdrawNotices, type Notice } from "./notify";
import { copyFiles, eraseStored } from "./files";
import { loadMessages, parseMeta, previewOf } from "./view";

type Db = Prisma.TransactionClient | typeof prisma;

const NO_MESSAGE = fail("not-found", "This message doesn't exist anymore.");
const JOIN_FIRST = fail("forbidden", "Join this channel to take part.");
const ARCHIVED = fail("forbidden", "This conversation is archived. It can be read, but nothing can be added.");

const inMain = Prisma.sql`(m."threadRootId" IS NULL OR m."alsoInMain")`;
const oldestFirst = Prisma.sql`m."seq" ASC`;
const newestFirst = Prisma.sql`m."seq" DESC`;

/* ─── Reading ─────────────────────────────────────────────────────────────── */

export interface PageQuery {
  before?: number;
  after?: number;
  around?: number;
}

export async function listMessages(viewer: Viewer, conversationId: string, query: PageQuery): Promise<Result<MessagePage>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  // Read before the messages: news in between is then fetched twice, not lost.
  const { revision } = await prisma.chatConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { revision: true } });
  const page = (where: Prisma.Sql, order: Prisma.Sql, limit: number) =>
    loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`m."conversationId" = ${conversationId} AND ${inMain} AND ${where}`, order, limit);

  if (query.around !== undefined) {
    const half = PAGE_SIZE / 2;
    const [older, newer] = await Promise.all([
      page(Prisma.sql`m."seq" <= ${query.around}`, newestFirst, half + 1),
      page(Prisma.sql`m."seq" > ${query.around}`, oldestFirst, half + 1),
    ]);
    return done({ messages: [...older.slice(0, half).reverse(), ...newer.slice(0, half)], revision, hasOlder: older.length > half, hasNewer: newer.length > half });
  }
  if (query.after !== undefined) {
    const rows = await page(Prisma.sql`m."seq" > ${query.after}`, oldestFirst, PAGE_SIZE + 1);
    return done({ messages: rows.slice(0, PAGE_SIZE), revision, hasOlder: true, hasNewer: rows.length > PAGE_SIZE });
  }
  const rows = await page(query.before === undefined ? Prisma.sql`TRUE` : Prisma.sql`m."seq" < ${query.before}`, newestFirst, PAGE_SIZE + 1);
  return done({ messages: rows.slice(0, PAGE_SIZE).reverse(), revision, hasOlder: rows.length > PAGE_SIZE, hasNewer: query.before !== undefined });
}

const MAX_CHANGES = 200;

/** Everything that changed since a revision, thread replies included. */
export async function changesSince(viewer: Viewer, conversationId: string, since: number): Promise<Result<ChangesPage>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  const { revision } = await prisma.chatConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { revision: true } });
  if (revision <= since) return done({ messages: [], revision, reset: false });
  const messages = await loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`m."conversationId" = ${conversationId} AND m."revision" > ${since}`, Prisma.sql`m."revision" ASC, m."seq" ASC`, MAX_CHANGES + 1);
  return done(messages.length > MAX_CHANGES ? { messages: [], revision, reset: true } : { messages, revision, reset: false });
}

export async function getMessage(viewer: Viewer, conversationId: string, messageId: string): Promise<Result<MessageView>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  const [message] = await loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`m."conversationId" = ${conversationId} AND m."id" = ${messageId}`, oldestFirst, 1);
  return message ? done(message) : NO_MESSAGE;
}

export interface ThreadPage {
  root: MessageView;
  replies: MessageView[];
  hasOlder: boolean;
  revision: number;
  following: boolean;
  lastReadSeq: number;
}

export async function getThread(viewer: Viewer, conversationId: string, rootId: string, before?: number): Promise<Result<ThreadPage>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  const { revision } = await prisma.chatConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { revision: true } });
  const mine = Prisma.sql`m."conversationId" = ${conversationId}`;
  const [[root], replies, follow] = await Promise.all([
    loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`${mine} AND m."id" = ${rootId} AND m."threadRootId" IS NULL`, oldestFirst, 1),
    loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`${mine} AND m."threadRootId" = ${rootId} ${before === undefined ? Prisma.empty : Prisma.sql`AND m."seq" < ${before}`}`, newestFirst, PAGE_SIZE + 1),
    prisma.chatThreadFollow.findUnique({ where: { rootId_userId: { rootId, userId: viewer.id } } }),
  ]);
  if (!root) return NO_MESSAGE;
  return done({ root, replies: replies.slice(0, PAGE_SIZE).reverse(), hasOlder: replies.length > PAGE_SIZE, revision, following: follow?.following ?? false, lastReadSeq: follow?.lastReadSeq ?? 0 });
}

/* ─── Writing ─────────────────────────────────────────────────────────────── */

interface Entry {
  conversationId: string;
  senderId: string | null;
  senderName: string;
  kind: MessageKind;
  body?: string;
  meta?: MessageMeta;
  clientId?: string;
  threadRootId?: string | null;
  alsoInMain?: boolean;
  replyToId?: string | null;
  mentionIds?: string[];
  /** The sender must hold a seat at the moment of writing. System entries need none. */
  needsSeat: boolean;
}

/**
 * Adds one entry, in one statement. The conversation's row is locked while
 * it takes the next number, so numbers follow the order of commits and a
 * reader never sees 12 before 11.
 */
export async function append(db: Db, entry: Entry): Promise<{ id: string; seq: number; revision: number } | null> {
  const id = randomUUID();
  const now = new Date();
  const root = entry.threadRootId ?? null;
  const main = root === null || entry.alsoInMain === true;
  const rows = await db.$queryRaw<{ seq: number; revision: number }[]>`
    WITH conv AS (
      UPDATE "ChatConversation" c SET "lastSeq" = c."lastSeq" + 1, "revision" = c."revision" + 1, "updatedAt" = ${now},
        "lastMessageAt" = CASE WHEN ${main && entry.kind !== "system"}::boolean THEN ${now} ELSE c."lastMessageAt" END
      WHERE c."id" = ${entry.conversationId} AND (NOT ${entry.needsSeat}::boolean OR (c."archivedAt" IS NULL AND EXISTS (
        SELECT 1 FROM "ChatMember" s WHERE s."conversationId" = c."id" AND s."userId" = ${entry.senderId}::text)))
      RETURNING c."lastSeq" AS "seq", c."revision"
    ), root AS (
      UPDATE "ChatMessage" r SET "replyCount" = r."replyCount" + 1, "lastReplyAt" = ${now}, "revision" = conv."revision" FROM conv WHERE r."id" = ${root}::text RETURNING r."seq"
    ), msg AS (
      INSERT INTO "ChatMessage" ("id", "conversationId", "senderId", "senderName", "kind", "body", "metaJson", "clientId", "seq", "anchorSeq", "revision", "threadRootId", "alsoInMain", "replyToId", "createdAt")
      SELECT ${id}, ${entry.conversationId}, ${entry.senderId}::text, ${entry.senderName}, ${entry.kind}, ${entry.body ?? ""}, ${JSON.stringify(entry.meta ?? {})}, ${entry.clientId ?? id},
        conv."seq", COALESCE((SELECT "seq" FROM root), conv."seq"), conv."revision", ${root}::text, ${root !== null && main}::boolean, ${entry.replyToId ?? null}::text, ${now} FROM conv
      RETURNING "id"
    ), seat AS (
      UPDATE "ChatMember" s SET "archivedAt" = NULL,
        "lastReadSeq" = CASE WHEN s."userId" = ${entry.senderId}::text AND ${main}::boolean THEN conv."seq" ELSE s."lastReadSeq" END,
        "markedUnread" = CASE WHEN s."userId" = ${entry.senderId}::text THEN FALSE ELSE s."markedUnread" END
      FROM conv WHERE ${main && entry.kind !== "system"}::boolean AND s."conversationId" = ${entry.conversationId} AND (s."userId" = ${entry.senderId}::text OR (s."archivedAt" IS NOT NULL AND s."notify" <> 'none'))
    ), called AS (
      INSERT INTO "ChatMention" ("id", "messageId", "conversationId", "userId")
      SELECT gen_random_uuid()::text, ${id}, ${entry.conversationId}, u FROM unnest(${entry.mentionIds ?? []}::text[]) u, conv
    )
    SELECT "seq", "revision" FROM conv`;
  return rows[0] ? { id, ...rows[0] } : null;
}

/** An entry about the conversation itself, and news of it to everybody in it. */
export async function appendSystem(conversationId: string, actor: { id: string | null; name: string }, meta: MessageMeta, kind: MessageKind = "system"): Promise<string | null> {
  const added = await append(prisma, { conversationId, senderId: actor.id, senderName: actor.name, kind, meta, needsSeat: false });
  if (added) await announce(conversationId, added.revision);
  return added?.id ?? null;
}

export async function announce(conversationId: string, revision: number, seats?: SeatRow[]): Promise<void> {
  publish((seats ?? (await seatsOf(conversationId))).map((seat) => seat.userId), { k: "conv", c: conversationId, r: revision });
}

export interface SendInput {
  clientId: string;
  body: string;
  fileIds?: string[];
  replyToId?: string | null;
  threadRootId?: string | null;
  alsoInMain?: boolean;
  meta?: MessageMeta;
}

export async function sendMessage(viewer: Viewer, conversationId: string, input: SendInput): Promise<Result<MessageView>> {
  const body = input.body.replace(/\r\n?/g, "\n").trim();
  const fileIds = [...new Set(input.fileIds ?? [])];
  if (!body && fileIds.length === 0) return fail("invalid", "Write something first.");
  if (body.length > MAX_MESSAGE_CHARS) return fail("invalid", `A message can have up to ${MAX_MESSAGE_CHARS.toLocaleString("en-US")} characters. Send the text as a file instead.`);
  if (fileIds.length > MAX_FILES_PER_MESSAGE) return fail("invalid", `Up to ${MAX_FILES_PER_MESSAGE} files fit in one message.`);

  const related = [input.replyToId, input.threadRootId].filter((id): id is string => Boolean(id));
  const [access, seats, files, targets] = await Promise.all([
    loadAccess(viewer.id, conversationId),
    seatsOf(conversationId),
    fileIds.length ? prisma.chatFile.findMany({ where: { id: { in: fileIds }, conversationId, uploaderId: viewer.id, status: "ready", messageId: null }, select: { id: true, purpose: true, fileName: true } }) : [],
    related.length ? prisma.chatMessage.findMany({ where: { id: { in: related }, conversationId, deletedAt: null }, select: { id: true, threadRootId: true, anchorSeq: true, kind: true } }) : [],
  ]);
  if (!access) return NO_CONVERSATION;
  if (!access.seat) return JOIN_FIRST;
  if (access.archived) return ARCHIVED;
  const visible = targets.filter((target) => target.anchorSeq > access.historyFromSeq);
  const root = input.threadRootId ? visible.find((target) => target.id === input.threadRootId && target.threadRootId === null && target.kind !== "system") : null;
  if (input.threadRootId && !root) return fail("not-found", "The message this thread belongs to was deleted.");
  // In an announcement channel everybody may still answer in a thread.
  if (!access.can.post && (!root || input.alsoInMain)) return fail("forbidden", "Only admins can post here. You can reply in a thread.");
  if (input.replyToId && !visible.some((target) => target.id === input.replyToId)) return fail("not-found", "The message you're replying to was deleted.");

  const everyone = mentionsEveryone(body);
  if (everyone && !access.can.mentionEveryone) return fail("forbidden", "You can't mention everyone here.");
  const mentionIds = mentionTargets(body, seats, viewer.id);

  const entry: Entry = {
    conversationId,
    senderId: viewer.id,
    senderName: viewer.name,
    kind: files.some((file) => file.purpose === "voice") ? "voice" : "text",
    body,
    meta: input.meta,
    clientId: input.clientId,
    threadRootId: root?.id ?? null,
    alsoInMain: input.alsoInMain,
    replyToId: input.replyToId,
    mentionIds,
    needsSeat: true,
  };
  let added: Awaited<ReturnType<typeof append>>;
  try {
    // A second try of something that arrived: the files already hang on it.
    if (files.length !== fileIds.length) {
      const earlier = await sentBefore(viewer, access, input.clientId);
      return earlier ? done(earlier) : fail("invalid", "A file didn't finish uploading. Add it again.");
    }
    added = files.length
      ? await prisma.$transaction(async (tx) => {
          const row = await append(tx, entry);
          if (row) {
            const claimed = await tx.chatFile.updateMany({ where: { id: { in: fileIds }, messageId: null, status: "ready" }, data: { messageId: row.id } });
            if (claimed.count !== fileIds.length) throw new Error("file claimed twice");
          }
          return row;
        }, TX)
      : await append(prisma, entry);
  } catch (error) {
    if (isUniqueViolation(error)) {
      const earlier = await sentBefore(viewer, access, input.clientId);
      if (earlier) return done(earlier);
    }
    if (isGuardRefusal(error)) return NO_CONVERSATION;
    throw error;
  }
  if (!added) return NO_CONVERSATION;

  const { seq, revision, id } = added;
  publish(seats.map((seat) => seat.userId), { k: "conv", c: conversationId, r: revision });
  later(() => tell({ access, viewer, seats, id, seq, body, fileName: files[0]?.fileName ?? null, kind: entry.kind, rootId: root?.id ?? null, inMain: !root || Boolean(input.alsoInMain), mentionIds, everyone }));
  const [message] = await loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`m."id" = ${id}`, oldestFirst, 1);
  return message ? done(message) : NO_MESSAGE;
}

async function sentBefore(viewer: Viewer, access: Access, clientId: string): Promise<MessageView | null> {
  const [message] = await loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`m."conversationId" = ${access.id} AND m."senderId" = ${viewer.id} AND m."clientId" = ${clientId}`, oldestFirst, 1);
  return message ?? null;
}

function mentionTargets(body: string, seats: SeatRow[], senderId: string): string[] {
  const named = new Set(mentionedIds(body));
  const everyone = mentionsEveryone(body);
  return seats.filter((seat) => seat.userId !== senderId && (everyone || named.has(seat.userId))).map((seat) => seat.userId);
}

/* ─── Who hears about it ──────────────────────────────────────────────────── */

interface News {
  access: Access;
  viewer: Viewer;
  seats: SeatRow[];
  id: string;
  seq: number;
  body: string;
  kind: MessageKind;
  fileName: string | null;
  rootId: string | null;
  inMain: boolean;
  mentionIds: string[];
  everyone: boolean;
}

export const hrefOf = (conversationId: string, extra?: { message?: string; thread?: string }) => {
  const query = new URLSearchParams();
  if (extra?.thread) query.set("thread", extra.thread);
  if (extra?.message) query.set("message", extra.message);
  const text = query.toString();
  return `/communicate/${conversationId}${text ? `?${text}` : ""}`;
};

async function tell(news: News): Promise<void> {
  const { access, viewer, seats, rootId } = news;
  if (rootId) await followThread(rootId, [viewer.id], news.seq);
  const [followers, profiles] = await Promise.all([
    rootId ? prisma.chatThreadFollow.findMany({ where: { rootId, following: true }, select: { userId: true } }) : [],
    prisma.chatProfile.findMany({ where: { userId: { in: seats.map((seat) => seat.userId) } }, select: { userId: true, notifyDirect: true, notifyMentions: true, notifyThreads: true } }),
  ]);
  const inThread = new Set(followers.map((follow) => follow.userId));
  if (rootId) {
    // Whoever wrote the message a thread hangs on hears about it.
    const starter = await prisma.chatMessage.findUnique({ where: { id: rootId }, select: { senderId: true } });
    const newcomers = [starter?.senderId, ...news.mentionIds].filter((id): id is string => Boolean(id) && !inThread.has(id!));
    if (newcomers.length) {
      await followThread(rootId, newcomers);
      const now = await prisma.chatThreadFollow.findMany({ where: { rootId, following: true, userId: { in: newcomers } }, select: { userId: true } });
      now.forEach((follow) => inThread.add(follow.userId));
    }
  }
  const wants = new Map(profiles.map((profile) => [profile.userId, profile]));
  const names = seats.map((seat) => ({ id: seat.userId, name: seat.name }));
  const text = previewOf({ kind: news.kind, body: news.body, meta: {}, senderName: viewer.name, names, fileName: news.fileName });
  const where = access.kind === "channel" ? ` in #${access.name}` : access.kind === "group" ? ` in ${access.name || "a group"}` : "";
  const notices: Notice[] = [];
  for (const seat of seats) {
    if (seat.userId === viewer.id || isMuted(seat) || seat.notify === "none") continue;
    const want = wants.get(seat.userId);
    const base = { userId: seat.userId, body: text, sourceId: access.id, sourceItemId: news.id };
    if (news.mentionIds.includes(seat.userId)) {
      if (want?.notifyMentions === false) continue;
      notices.push({ ...base, kind: "mention", title: `${viewer.name} mentioned ${news.everyone ? "everyone" : "you"}${where}`, href: hrefOf(access.id, { message: news.id, thread: rootId ?? undefined }), dedupeKey: `mention:${news.id}` });
    } else if (rootId && inThread.has(seat.userId)) {
      if (want?.notifyThreads === false) continue;
      notices.push({ ...base, kind: "thread", title: `${viewer.name} replied in a thread${where}`, href: hrefOf(access.id, { message: news.id, thread: rootId }), dedupeKey: `thread:${rootId}` });
    } else if (news.inMain && seat.notify === "all") {
      if (access.kind === "direct" && want?.notifyDirect === false) continue;
      const announcement = access.category === "announcement";
      notices.push({ ...base, kind: announcement ? "announcement" : "message", title: `${viewer.name}${where}`, href: hrefOf(access.id), dedupeKey: `chat:${access.id}` });
    }
  }
  await notify(notices);
}

/** Following starts by taking part; somebody who stopped following stays out. */
async function followThread(rootId: string, userIds: string[], readTo = 0): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "ChatThreadFollow" ("id", "rootId", "userId", "following", "lastReadSeq", "updatedAt")
    SELECT gen_random_uuid()::text, ${rootId}, u, TRUE, ${readTo}, now() FROM unnest(${userIds}::text[]) u
    ON CONFLICT ("rootId", "userId") DO UPDATE SET "lastReadSeq" = GREATEST("ChatThreadFollow"."lastReadSeq", EXCLUDED."lastReadSeq"), "updatedAt" = now()`;
}

/* ─── Changing a message ──────────────────────────────────────────────────── */

interface Target {
  access: Access;
  message: { id: string; senderId: string | null; kind: string; body: string; seq: number; anchorSeq: number; createdAt: Date; threadRootId: string | null; metaJson: string; pinnedAt: Date | null };
}

async function target(viewer: Viewer, conversationId: string, messageId: string): Promise<Result<Target>> {
  const [access, message] = await Promise.all([
    loadAccess(viewer.id, conversationId),
    prisma.chatMessage.findFirst({
      where: { id: messageId, conversationId, deletedAt: null },
      select: { id: true, senderId: true, kind: true, body: true, seq: true, anchorSeq: true, createdAt: true, threadRootId: true, metaJson: true, pinnedAt: true },
    }),
  ]);
  if (!access) return NO_CONVERSATION;
  if (!message || message.anchorSeq <= access.historyFromSeq) return NO_MESSAGE;
  return done({ access, message });
}

/** Numbers a change to a message, so that windows find it when they catch up. */
async function bump(db: Db, conversationId: string, messageId: string): Promise<number> {
  const rows = await db.$queryRaw<{ revision: number }[]>`
    WITH conv AS (UPDATE "ChatConversation" SET "revision" = "revision" + 1, "updatedAt" = now() WHERE "id" = ${conversationId} RETURNING "revision")
    UPDATE "ChatMessage" m SET "revision" = conv."revision" FROM conv WHERE m."id" = ${messageId} RETURNING m."revision"`;
  return rows[0]?.revision ?? 0;
}

async function changed(viewer: Viewer, access: Access, messageId: string, revision: number): Promise<Result<MessageView>> {
  later(() => announce(access.id, revision));
  const [message] = await loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`m."id" = ${messageId}`, oldestFirst, 1);
  return message ? done(message) : NO_MESSAGE;
}

export async function editMessage(viewer: Viewer, conversationId: string, messageId: string, text: string): Promise<Result<MessageView>> {
  const found = await target(viewer, conversationId, messageId);
  if (!found.ok) return found;
  const { access, message } = found.data;
  if (message.senderId !== viewer.id) return fail("forbidden", "You can only edit your own messages.");
  if (message.kind !== "text") return fail("invalid", "This can't be edited.");
  if (!access.can.react) return access.seat ? ARCHIVED : JOIN_FIRST;
  const minutes = access.policy.editWindowMinutes;
  if (minutes !== null && Date.now() - message.createdAt.getTime() > minutes * 60_000) {
    return fail("forbidden", minutes === 0 ? "Messages can't be edited in this organization." : `Messages can be edited for ${minutes} minutes after sending.`);
  }
  const body = text.replace(/\r\n?/g, "\n").trim();
  if (!body) return fail("invalid", "Write something, or delete the message.");
  if (body.length > MAX_MESSAGE_CHARS) return fail("invalid", "This is too long for a message.");
  if (body === message.body) return getMessage(viewer, conversationId, messageId);
  if (mentionsEveryone(body) && !mentionsEveryone(message.body) && !access.can.mentionEveryone) return fail("forbidden", "You can't mention everyone here.");

  const seats = await seatsOf(conversationId);
  const mentionIds = mentionTargets(body, seats, viewer.id);
  const { revision, fresh } = await prisma.$transaction(async (tx) => {
    const before = await tx.chatMention.findMany({ where: { messageId }, select: { userId: true } });
    await tx.chatMessageVersion.create({ data: { messageId, body: message.body } });
    await tx.chatMessage.update({ where: { id: messageId }, data: { body, editedAt: new Date() } });
    await tx.chatMention.deleteMany({ where: { messageId, userId: { notIn: mentionIds } } });
    await tx.chatMention.createMany({ data: mentionIds.map((userId) => ({ messageId, conversationId, userId })), skipDuplicates: true });
    return { revision: await bump(tx, conversationId, messageId), fresh: mentionIds.filter((id) => !before.some((row) => row.userId === id)) };
  }, TX);
  later(async () => {
    // The list shows what the message says now, and only new names are called.
    const names = seats.map((seat) => ({ id: seat.userId, name: seat.name }));
    await prisma.notification.updateMany({ where: { sourceItemId: messageId }, data: { body: previewOf({ kind: "text", body, meta: {}, senderName: viewer.name, names }) } });
    const only = seats.filter((seat) => fresh.includes(seat.userId));
    if (only.length) await tell({ access, viewer, seats: only, id: messageId, seq: message.seq, body, kind: "text", fileName: null, rootId: null, inMain: false, mentionIds: fresh, everyone: mentionsEveryone(body) });
  });
  return changed(viewer, access, messageId, revision);
}

export async function deleteMessage(viewer: Viewer, conversationId: string, messageId: string): Promise<Result<MessageView>> {
  const found = await target(viewer, conversationId, messageId);
  if (!found.ok) return found;
  const { access, message } = found.data;
  if (message.kind === "system" || message.kind === "call") return fail("invalid", "This entry can't be deleted.");
  const own = message.senderId === viewer.id;
  if (!access.seat) return JOIN_FIRST;
  if (!access.can.deleteAny && !(own && access.policy.deleteMessages === "own")) {
    return fail("forbidden", own ? "In this organization only admins delete messages." : "You can only delete your own messages.");
  }
  const revision = await eraseMessages(conversationId, [messageId], viewer.id);
  return changed(viewer, access, messageId, revision);
}

/**
 * Deleting takes the words, earlier versions, files, reactions and
 * notifications. What stays is the place in the conversation.
 */
export async function eraseMessages(conversationId: string, messageIds: string[], byUserId: string | null): Promise<number> {
  const { revision, keys } = await prisma.$transaction(async (tx) => {
    const files = await tx.chatFile.findMany({ where: { messageId: { in: messageIds } }, select: { storageKey: true } });
    await tx.chatFile.updateMany({ where: { messageId: { in: messageIds } }, data: { status: "removed", removedAt: new Date(), fileName: "Removed file", waveformJson: "[]" } });
    await tx.chatMessageVersion.deleteMany({ where: { messageId: { in: messageIds } } });
    await tx.chatReaction.deleteMany({ where: { messageId: { in: messageIds } } });
    await tx.chatMention.deleteMany({ where: { messageId: { in: messageIds } } });
    await tx.chatSaved.deleteMany({ where: { messageId: { in: messageIds } } });
    const rows = await tx.$queryRaw<{ revision: number }[]>`
      WITH conv AS (UPDATE "ChatConversation" SET "revision" = "revision" + 1, "updatedAt" = now() WHERE "id" = ${conversationId} RETURNING "revision")
      UPDATE "ChatMessage" m SET "revision" = conv."revision", "body" = '', "metaJson" = '{}', "deletedAt" = now(), "deletedById" = ${byUserId}::text, "pinnedAt" = NULL, "pinnedById" = NULL
      FROM conv WHERE m."id" = ANY(${messageIds}::text[]) RETURNING m."revision"`;
    return { revision: rows[0]?.revision ?? 0, keys: files.map((file) => file.storageKey) };
  }, TX);
  await withdrawNotices(messageIds);
  later(() => eraseStored(keys));
  return revision;
}

export async function listVersions(viewer: Viewer, conversationId: string, messageId: string): Promise<Result<{ body: string; at: string }[]>> {
  const found = await target(viewer, conversationId, messageId);
  if (!found.ok) return found;
  const rows = await prisma.chatMessageVersion.findMany({ where: { messageId }, orderBy: { createdAt: "desc" }, take: 50 });
  return done(rows.map((row) => ({ body: row.body, at: row.createdAt.toISOString() })));
}

/** A single emoji, not a word. */
const EMOJI = /^(?:\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier}|\u200D\p{Extended_Pictographic})*|\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3)$/u;
const MAX_KINDS_OF_REACTION = 20;

export async function react(viewer: Viewer, conversationId: string, messageId: string, emoji: string, on: boolean): Promise<Result<MessageView>> {
  if (!EMOJI.test(emoji)) return fail("invalid", "React with one emoji.");
  const found = await target(viewer, conversationId, messageId);
  if (!found.ok) return found;
  const { access, message } = found.data;
  if (!access.can.react) return access.seat ? ARCHIVED : JOIN_FIRST;
  if (message.kind === "system") return fail("invalid", "This entry can't have reactions.");
  if (on) {
    const kinds = await prisma.chatReaction.groupBy({ by: ["emoji"], where: { messageId } });
    if (kinds.length >= MAX_KINDS_OF_REACTION && !kinds.some((kind) => kind.emoji === emoji)) return fail("invalid", "This message has enough different reactions.");
    await prisma.chatReaction.createMany({ data: [{ messageId, userId: viewer.id, emoji }], skipDuplicates: true });
  } else await prisma.chatReaction.deleteMany({ where: { messageId, userId: viewer.id, emoji } });
  return changed(viewer, access, messageId, await bump(prisma, conversationId, messageId));
}

export async function pin(viewer: Viewer, conversationId: string, messageId: string, on: boolean): Promise<Result<MessageView>> {
  const found = await target(viewer, conversationId, messageId);
  if (!found.ok) return found;
  const { access, message } = found.data;
  if (!access.can.post) return access.seat ? fail("forbidden", "Only admins can pin messages here.") : JOIN_FIRST;
  if (message.kind === "system") return fail("invalid", "This entry can't be pinned.");
  await prisma.chatMessage.update({ where: { id: messageId }, data: on ? { pinnedAt: message.pinnedAt ?? new Date(), pinnedById: viewer.id } : { pinnedAt: null, pinnedById: null } });
  return changed(viewer, access, messageId, await bump(prisma, conversationId, messageId));
}

/** Marks a question or thread as settled. Anybody in the conversation can. */
export async function resolve(viewer: Viewer, conversationId: string, messageId: string, on: boolean): Promise<Result<MessageView>> {
  const found = await target(viewer, conversationId, messageId);
  if (!found.ok) return found;
  const { access, message } = found.data;
  if (!access.can.react) return access.seat ? ARCHIVED : JOIN_FIRST;
  if (message.threadRootId || message.kind === "system") return fail("invalid", "Only the first message of a thread can be marked as resolved.");
  await prisma.chatMessage.update({ where: { id: messageId }, data: on ? { resolvedAt: new Date(), resolvedById: viewer.id } : { resolvedAt: null, resolvedById: null } });
  return changed(viewer, access, messageId, await bump(prisma, conversationId, messageId));
}

export async function save(viewer: Viewer, conversationId: string, messageId: string, on: boolean): Promise<Result<{ saved: boolean }>> {
  const found = await target(viewer, conversationId, messageId);
  if (!found.ok) return found;
  if (on) await prisma.chatSaved.createMany({ data: [{ messageId, userId: viewer.id }], skipDuplicates: true });
  else await prisma.chatSaved.deleteMany({ where: { messageId, userId: viewer.id } });
  return done({ saved: on });
}

export async function forwardMessage(viewer: Viewer, conversationId: string, messageId: string, to: string, input: { clientId: string; comment: string }): Promise<Result<MessageView>> {
  const [found, destination] = await Promise.all([target(viewer, conversationId, messageId), loadAccess(viewer.id, to)]);
  if (!found.ok) return found;
  if (!destination) return NO_CONVERSATION;
  if (!destination.can.post) return fail("forbidden", "You can't post in that conversation.");
  const { message } = found.data;
  if (message.kind !== "text" && message.kind !== "voice") return fail("invalid", "This entry can't be forwarded.");
  const [[view], files] = await Promise.all([
    loadMessages(viewer.id, found.data.access.historyFromSeq, Prisma.sql`m."id" = ${messageId}`, oldestFirst, 1),
    prisma.chatFile.findMany({ where: { messageId, status: "ready" } }),
  ]);
  const names = new Map((view?.mentions ?? []).map((person) => [person.id, person.name]));
  // Names stay readable, but forwarding calls nobody.
  const body = message.body.replace(/<@([A-Za-z0-9-]{1,64})>/g, (_, id: string) => `@${names.get(id) ?? "someone"}`).replaceAll("<!everyone>", "@everyone");
  const comment = input.comment.trim();
  const copies = await copyFiles(files, to, viewer);
  if (!copies.ok) return copies;
  const origin = parseMeta(message.metaJson).forwarded;
  return sendMessage(viewer, to, {
    clientId: input.clientId,
    body: [comment, body].filter(Boolean).join("\n\n"),
    fileIds: copies.data,
    meta: { forwarded: origin ?? { senderName: view?.senderName ?? "", at: message.createdAt.toISOString() } },
  });
}

/* ─── Read marks and typing ───────────────────────────────────────────────── */

export async function markRead(viewer: Viewer, conversationId: string, seq: number): Promise<Result<{ lastReadSeq: number }>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (!access.seat) return done({ lastReadSeq: 0 });
  const rows = await prisma.$queryRaw<{ lastReadSeq: number }[]>`
    UPDATE "ChatMember" s SET "lastReadSeq" = GREATEST(s."lastReadSeq", LEAST(${seq}, c."lastSeq")), "deliveredSeq" = GREATEST(s."deliveredSeq", LEAST(${seq}, c."lastSeq")), "markedUnread" = FALSE
    FROM "ChatConversation" c WHERE c."id" = s."conversationId" AND s."conversationId" = ${conversationId} AND s."userId" = ${viewer.id} RETURNING s."lastReadSeq"`;
  const lastReadSeq = rows[0]?.lastReadSeq ?? 0;
  later(async () => {
    await settleNotices(viewer.id, { sourceId: conversationId, kinds: ["message", "mention", "announcement", "call", "invitation"] });
    // The person's other windows, and the others if they may know.
    const [seats, profile] = await Promise.all([seatsOf(conversationId), prisma.chatProfile.findUnique({ where: { userId: viewer.id }, select: { readReceipts: true } })]);
    const open = seats.length <= SMALL_CONVERSATION && profile?.readReceipts !== false;
    if (lastReadSeq > access.seat!.lastReadSeq) publish(open ? seats.map((seat) => seat.userId) : [viewer.id], { k: "read", c: conversationId, u: viewer.id, s: lastReadSeq });
  });
  return done({ lastReadSeq });
}

export async function readThread(viewer: Viewer, conversationId: string, rootId: string, seq: number): Promise<Result> {
  const found = await target(viewer, conversationId, rootId);
  if (!found.ok) return found;
  await prisma.chatThreadFollow.updateMany({ where: { rootId, userId: viewer.id, lastReadSeq: { lt: seq } }, data: { lastReadSeq: seq } });
  later(async () => {
    const replies = await prisma.chatMessage.findMany({ where: { threadRootId: rootId }, select: { id: true } });
    const { count } = await prisma.notification.updateMany({ where: { userId: viewer.id, readAt: null, kind: { in: ["thread", "mention"] }, sourceItemId: { in: replies.map((reply) => reply.id) } }, data: { readAt: new Date() } });
    if (count) publish([viewer.id], { k: "notify" });
  });
  return done(undefined);
}

export async function follow(viewer: Viewer, conversationId: string, rootId: string, on: boolean): Promise<Result<{ following: boolean }>> {
  const found = await target(viewer, conversationId, rootId);
  if (!found.ok) return found;
  if (!found.data.access.seat) return JOIN_FIRST;
  if (found.data.message.threadRootId) return NO_MESSAGE;
  await prisma.chatThreadFollow.upsert({
    where: { rootId_userId: { rootId, userId: viewer.id } },
    create: { rootId, userId: viewer.id, following: on },
    update: { following: on },
  });
  return done({ following: on });
}

export async function typing(viewer: Viewer, conversationId: string, threadRootId: string | null): Promise<Result> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access?.seat) return NO_CONVERSATION;
  if (!access.can.react) return done(undefined);
  later(async () => {
    const seats = await seatsOf(conversationId);
    if (seats.length <= SMALL_CONVERSATION) publish(seats.map((seat) => seat.userId).filter((id) => id !== viewer.id), { k: "typing", c: conversationId, u: viewer.id, t: threadRootId });
  });
  return done(undefined);
}
