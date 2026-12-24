import { Prisma } from "@prisma/client";
import type { ConversationKind, MessageView } from "@/lib/communicate/model";
import { prisma } from "@/lib/server/db";
import { done, historyFromSql, loadAccess, NO_CONVERSATION, readableSql, type Result, type Viewer } from "./access";
import { summaries } from "./conversations";
import { loadMessages } from "./view";

/**
 * Finding messages across conversations. The condition for what may be read
 * is part of every query, so nothing has to be filtered out afterwards.
 */

export interface MessageHit extends MessageView {
  conversation: { id: string; kind: ConversationKind; title: string };
}

const newest = Prisma.sql`m."createdAt" DESC, m."id" DESC`;

async function hits(viewer: Viewer, where: Prisma.Sql, order: Prisma.Sql, limit: number): Promise<MessageHit[]> {
  const messages = await loadMessages(viewer.id, historyFromSql(viewer.id), Prisma.sql`${readableSql(viewer.id)} AND m."deletedAt" IS NULL AND ${where}`, order, limit);
  const ids = [...new Set(messages.map((message) => message.conversationId))];
  const rooms = new Map(ids.length ? (await summaries(viewer.id, Prisma.sql`c."id" = ANY(${ids}::text[])`)).map((room) => [room.id, room]) : []);
  return messages.flatMap((message) => {
    const room = rooms.get(message.conversationId);
    return room ? [{ ...message, conversation: { id: room.id, kind: room.kind, title: room.title } }] : [];
  });
}

export interface SearchQuery {
  q: string;
  conversationId?: string;
  fromUserId?: string;
  after?: Date;
  /** Exclusive; also the cursor. */
  before?: Date;
  has?: "file" | "link";
}

const PAGE = 25;
const like = (term: string) => `%${term.replace(/[\\%_]/g, "\\$&")}%`;

export async function searchMessages(viewer: Viewer, query: SearchQuery): Promise<Result<{ messages: MessageHit[]; hasMore: boolean }>> {
  const terms = query.q.trim().split(/\s+/).filter(Boolean).slice(0, 8);
  const parts: Prisma.Sql[] = [Prisma.sql`m."kind" IN ('text', 'voice')`];
  for (const term of terms) {
    parts.push(Prisma.sql`(m."body" ILIKE ${like(term)} OR EXISTS (SELECT 1 FROM "ChatFile" sf WHERE sf."messageId" = m."id" AND sf."status" = 'ready' AND sf."fileName" ILIKE ${like(term)}))`);
  }
  if (query.conversationId) parts.push(Prisma.sql`m."conversationId" = ${query.conversationId}`);
  if (query.fromUserId) parts.push(Prisma.sql`m."senderId" = ${query.fromUserId}`);
  if (query.after) parts.push(Prisma.sql`m."createdAt" >= ${query.after}`);
  if (query.before) parts.push(Prisma.sql`m."createdAt" < ${query.before}`);
  if (query.has === "file") parts.push(Prisma.sql`EXISTS (SELECT 1 FROM "ChatFile" hf WHERE hf."messageId" = m."id" AND hf."status" = 'ready')`);
  if (query.has === "link") parts.push(Prisma.sql`m."body" ~* 'https?://'`);
  if (terms.length === 0 && !query.has && !query.fromUserId) return done({ messages: [], hasMore: false });
  const rows = await hits(viewer, Prisma.join(parts, " AND "), newest, PAGE + 1);
  return done({ messages: rows.slice(0, PAGE), hasMore: rows.length > PAGE });
}

/** Messages with most of these words, for answering a question. */
export async function relevantMessages(viewer: Viewer, words: string[], limit: number, organizationId: string): Promise<MessageHit[]> {
  if (words.length === 0) return [];
  const score = Prisma.join(words.map((word) => Prisma.sql`(CASE WHEN m."body" ILIKE ${like(word)} THEN 1 ELSE 0 END)`), " + ");
  const any = Prisma.join(words.map((word) => Prisma.sql`m."body" ILIKE ${like(word)}`), " OR ");
  return hits(viewer, Prisma.sql`m."kind" = 'text' AND c."organizationId" = ${organizationId} AND (${any})`, Prisma.sql`(${score}) DESC, m."createdAt" DESC`, limit);
}

export async function listMentions(viewer: Viewer, before?: Date): Promise<Result<{ messages: MessageHit[]; hasMore: boolean }>> {
  const rows = await hits(viewer, Prisma.sql`EXISTS (SELECT 1 FROM "ChatMention" x WHERE x."messageId" = m."id" AND x."userId" = ${viewer.id}) ${before ? Prisma.sql`AND m."createdAt" < ${before}` : Prisma.empty}`, newest, PAGE + 1);
  return done({ messages: rows.slice(0, PAGE), hasMore: rows.length > PAGE });
}

export async function listSaved(viewer: Viewer): Promise<Result<{ messages: MessageHit[]; hasMore: boolean }>> {
  const rows = await hits(
    viewer,
    Prisma.sql`EXISTS (SELECT 1 FROM "ChatSaved" x WHERE x."messageId" = m."id" AND x."userId" = ${viewer.id})`,
    Prisma.sql`(SELECT x."createdAt" FROM "ChatSaved" x WHERE x."messageId" = m."id" AND x."userId" = ${viewer.id}) DESC`,
    201,
  );
  return done({ messages: rows.slice(0, 200), hasMore: rows.length > 200 });
}

export async function listPinned(viewer: Viewer, conversationId: string): Promise<Result<MessageView[]>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  return done(await loadMessages(viewer.id, access.historyFromSeq, Prisma.sql`m."conversationId" = ${conversationId} AND m."pinnedAt" IS NOT NULL AND m."deletedAt" IS NULL`, Prisma.sql`m."pinnedAt" DESC`, 100));
}

export interface ThreadEntry extends MessageHit {
  unreadReplies: number;
}

/** Threads the person takes part in or follows, the latest first. */
export async function listThreads(viewer: Viewer, before?: Date): Promise<Result<{ threads: ThreadEntry[]; hasMore: boolean }>> {
  const rows = await hits(
    viewer,
    Prisma.sql`m."replyCount" > 0 AND EXISTS (SELECT 1 FROM "ChatThreadFollow" t WHERE t."rootId" = m."id" AND t."userId" = ${viewer.id} AND t."following") ${before ? Prisma.sql`AND m."lastReplyAt" < ${before}` : Prisma.empty}`,
    Prisma.sql`m."lastReplyAt" DESC`,
    PAGE + 1,
  );
  const page = rows.slice(0, PAGE);
  const counts = page.length
    ? await prisma.$queryRaw<{ rootId: string; n: number }[]>`
        SELECT m."threadRootId" AS "rootId", count(*)::int AS "n" FROM "ChatMessage" m JOIN "ChatThreadFollow" t ON t."rootId" = m."threadRootId" AND t."userId" = ${viewer.id}
        WHERE m."threadRootId" = ANY(${page.map((row) => row.id)}::text[]) AND m."seq" > t."lastReadSeq" AND m."senderId" IS DISTINCT FROM ${viewer.id} AND m."deletedAt" IS NULL GROUP BY 1`
    : [];
  const unread = new Map(counts.map((row) => [row.rootId, row.n]));
  return done({ threads: page.map((row) => ({ ...row, unreadReplies: unread.get(row.id) ?? 0 })), hasMore: rows.length > PAGE });
}

export interface Badge {
  /** Conversations with something new that isn't muted. */
  unread: number;
  mentions: number;
  threads: number;
}

/** The numbers next to "Communicate", in one query. */
export async function unreadBadge(viewerId: string): Promise<Badge> {
  const rows = await prisma.$queryRaw<Badge[]>`
    WITH mine AS (
      SELECT s."conversationId", s."lastReadSeq", s."historyFromSeq", s."markedUnread", s."notify" FROM "ChatMember" s
      WHERE s."userId" = ${viewerId} AND s."archivedAt" IS NULL AND (s."mutedUntil" IS NULL OR s."mutedUntil" < now()) AND s."notify" <> 'none'
    )
    SELECT
      (SELECT count(*)::int FROM mine WHERE "markedUnread" OR ("notify" = 'all' AND EXISTS (
        SELECT 1 FROM "ChatMessage" m WHERE m."conversationId" = mine."conversationId" AND m."seq" > mine."lastReadSeq" AND m."anchorSeq" > mine."historyFromSeq" AND m."senderId" IS DISTINCT FROM ${viewerId}
          AND m."deletedAt" IS NULL AND m."kind" <> 'system' AND (m."threadRootId" IS NULL OR m."alsoInMain")))
        OR EXISTS (SELECT 1 FROM "ChatMention" x JOIN "ChatMessage" m ON m."id" = x."messageId" WHERE x."userId" = ${viewerId} AND x."conversationId" = mine."conversationId" AND m."seq" > mine."lastReadSeq" AND (m."threadRootId" IS NULL OR m."alsoInMain"))) AS "unread",
      (SELECT count(*)::int FROM "ChatMention" x JOIN "ChatMessage" m ON m."id" = x."messageId" JOIN mine ON mine."conversationId" = x."conversationId" WHERE x."userId" = ${viewerId} AND m."seq" > mine."lastReadSeq" AND (m."threadRootId" IS NULL OR m."alsoInMain")) AS "mentions",
      (SELECT count(*)::int FROM "ChatThreadFollow" t JOIN "ChatMessage" r ON r."id" = t."rootId" JOIN mine ON mine."conversationId" = r."conversationId" WHERE t."userId" = ${viewerId} AND t."following" AND EXISTS (
        SELECT 1 FROM "ChatMessage" m WHERE m."threadRootId" = t."rootId" AND m."seq" > t."lastReadSeq" AND m."senderId" IS DISTINCT FROM ${viewerId} AND m."deletedAt" IS NULL)) AS "threads"`;
  return rows[0] ?? { unread: 0, mentions: 0, threads: 0 };
}
