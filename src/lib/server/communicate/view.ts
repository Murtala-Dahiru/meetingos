import { Prisma } from "@prisma/client";
import { plainText } from "@/lib/communicate/format";
import { describeSystem, formatDuration, type ChatFileView, type MessageKind, type MessageMeta, type MessageView } from "@/lib/communicate/model";
import { prisma } from "@/lib/server/db";

/**
 * Turns stored messages into what a person is shown. One query, whatever the
 * number of messages. The caller has already decided that the viewer may
 * read them; `from` still hides quotes of history from before their time.
 */

interface JsonFile {
  id: string;
  purpose: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  waveformJson: string;
  status: string;
  uploaderName: string;
  createdAt: string;
}

export interface MessageRow {
  id: string;
  conversationId: string;
  clientId: string;
  seq: number;
  revision: number;
  kind: string;
  body: string;
  metaJson: string;
  senderId: string | null;
  senderName: string;
  createdAt: Date;
  editedAt: Date | null;
  deletedAt: Date | null;
  threadRootId: string | null;
  alsoInMain: boolean;
  replyToId: string | null;
  replyCount: number;
  lastReplyAt: Date | null;
  resolvedAt: Date | null;
  pinnedAt: Date | null;
  quote: { id: string; seq: number; senderName: string; body: string; kind: string; metaJson: string; deleted: boolean; names: { id: string; name: string }[] | null; fileName: string | null } | null;
  files: JsonFile[] | null;
  reactions: { emoji: string; userId: string; name: string }[] | null;
  mentions: { id: string; name: string }[] | null;
  threadPeople: { id: string; name: string }[] | null;
  saved: boolean;
}

/** Timestamps inside JSON come without a zone; the database runs in UTC. */
const iso = (value: string) => (/[zZ]|[+-]\d\d:?\d\d$/.test(value) ? value : `${value}Z`);

export const parseMeta = (json: string): MessageMeta => {
  try {
    return JSON.parse(json) as MessageMeta;
  } catch {
    return {};
  }
};

export function previewKind(mimeType: string): ChatFileView["preview"] {
  if (/^image\/(png|jpeg|gif|webp)$/.test(mimeType)) return "image";
  if (mimeType.startsWith("video/")) return "video";
  if (mimeType.startsWith("audio/")) return "audio";
  return mimeType === "application/pdf" ? "pdf" : null;
}

export function fileView(file: JsonFile): ChatFileView {
  let waveform: number[] = [];
  try {
    waveform = JSON.parse(file.waveformJson) as number[];
  } catch {
    // Drawn flat.
  }
  const removed = file.status !== "ready";
  return {
    id: file.id,
    purpose: file.purpose as ChatFileView["purpose"],
    name: file.fileName,
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    width: file.width,
    height: file.height,
    durationMs: file.durationMs,
    waveform,
    preview: removed ? null : previewKind(file.mimeType),
    removed,
    uploaderName: file.uploaderName,
    createdAt: iso(file.createdAt),
  };
}

/** One line that stands for a message in lists, quotes and notifications. */
export function previewOf(message: { kind: string; body: string; meta: MessageMeta; senderName: string; names?: { id: string; name: string }[]; fileName?: string | null; durationMs?: number | null }, max = 160): string {
  const { meta } = message;
  if (message.kind === "system") return describeSystem(meta, message.senderName);
  if (message.kind === "voice") return `Voice message${message.durationMs ? `, ${formatDuration(message.durationMs / 1000)}` : ""}`;
  if (message.kind === "call") {
    const what = meta.media === "video" ? "Video call" : "Call";
    return meta.status === "missed" ? `Missed ${what.toLowerCase()}` : meta.status === "declined" ? `${what} declined` : meta.status === "cancelled" ? `${what} cancelled` : meta.durationSeconds ? `${what}, ${formatDuration(meta.durationSeconds)}` : what;
  }
  if (message.kind === "meeting") return meta.recap ? `Recap: ${meta.title}` : `Meeting: ${meta.title}`;
  const names = new Map((message.names ?? []).map((person) => [person.id, person.name]));
  return plainText(message.body, (id) => names.get(id) ?? "someone", max) || (message.fileName ? `File: ${message.fileName}` : "File");
}

const people = (id: Prisma.Sql) => Prisma.sql`(
  SELECT jsonb_agg(jsonb_build_object('id', u."id", 'name', u."name")) FROM "ChatMention" x JOIN "User" u ON u."id" = x."userId" WHERE x."messageId" = ${id}
)`;

/** `history`: messages up to this number stay hidden; an expression on "c" when several conversations are read. */
export async function loadMessages(viewerId: string, history: number | Prisma.Sql, where: Prisma.Sql, order: Prisma.Sql, limit: number): Promise<MessageView[]> {
  const from = typeof history === "number" ? Prisma.sql`${history}` : history;
  const rows = await prisma.$queryRaw<MessageRow[]>`
    SELECT m."id", m."conversationId", m."clientId", m."seq", m."revision", m."kind", m."body", m."metaJson", m."senderId", COALESCE(su."name", m."senderName") AS "senderName",
      m."createdAt", m."editedAt", m."deletedAt", m."threadRootId", m."alsoInMain", m."replyToId", m."replyCount", m."lastReplyAt", m."resolvedAt", m."pinnedAt",
      (SELECT jsonb_build_object('id', q."id", 'seq', q."seq", 'senderName', q."senderName", 'body', q."body", 'kind', q."kind", 'metaJson', q."metaJson", 'deleted', q."deletedAt" IS NOT NULL,
          'names', ${people(Prisma.sql`q."id"`)},
          'fileName', (SELECT f."fileName" FROM "ChatFile" f WHERE f."messageId" = q."id" ORDER BY f."createdAt" LIMIT 1))
        FROM "ChatMessage" q WHERE q."id" = m."replyToId" AND q."anchorSeq" > ${from}) AS "quote",
      (SELECT jsonb_agg(jsonb_build_object('id', f."id", 'purpose', f."purpose", 'fileName', f."fileName", 'mimeType', f."mimeType", 'sizeBytes', f."sizeBytes", 'width', f."width", 'height', f."height",
          'durationMs', f."durationMs", 'waveformJson', f."waveformJson", 'status', f."status", 'uploaderName', f."uploaderName", 'createdAt', f."createdAt") ORDER BY f."createdAt", f."id")
        FROM "ChatFile" f WHERE f."messageId" = m."id") AS "files",
      (SELECT jsonb_agg(jsonb_build_object('emoji', r."emoji", 'userId', r."userId", 'name', COALESCE(u."name", 'Former member')) ORDER BY r."createdAt", r."id")
        FROM "ChatReaction" r LEFT JOIN "User" u ON u."id" = r."userId" WHERE r."messageId" = m."id") AS "reactions",
      ${people(Prisma.sql`m."id"`)} AS "mentions",
      CASE WHEN m."replyCount" > 0 THEN (SELECT jsonb_agg(p) FROM (
        SELECT t."senderId" AS "id", MAX(t."senderName") AS "name" FROM "ChatMessage" t WHERE t."threadRootId" = m."id" AND t."senderId" IS NOT NULL AND t."deletedAt" IS NULL GROUP BY t."senderId" ORDER BY MAX(t."seq") DESC LIMIT 4) p) END AS "threadPeople",
      EXISTS (SELECT 1 FROM "ChatSaved" v WHERE v."messageId" = m."id" AND v."userId" = ${viewerId}) AS "saved"
    FROM "ChatMessage" m
    JOIN "ChatConversation" c ON c."id" = m."conversationId"
    LEFT JOIN "User" su ON su."id" = m."senderId"
    WHERE ${where} AND m."anchorSeq" > ${from}
    ORDER BY ${order}
    LIMIT ${limit}`;
  return rows.map((row) => messageView(row, viewerId));
}

function messageView(row: MessageRow, viewerId: string): MessageView {
  const gone = row.deletedAt !== null;
  const reactions = new Map<string, { emoji: string; count: number; mine: boolean; names: string[] }>();
  if (!gone) {
    for (const reaction of row.reactions ?? []) {
      const entry = reactions.get(reaction.emoji) ?? { emoji: reaction.emoji, count: 0, mine: false, names: [] };
      entry.count += 1;
      entry.mine ||= reaction.userId === viewerId;
      if (entry.names.length < 30) entry.names.push(reaction.userId === viewerId ? "You" : reaction.name);
      reactions.set(reaction.emoji, entry);
    }
  }
  const quote = row.quote;
  return {
    id: row.id,
    conversationId: row.conversationId,
    clientId: row.senderId === viewerId ? row.clientId : "",
    seq: row.seq,
    revision: row.revision,
    kind: row.kind as MessageKind,
    body: gone ? "" : row.body,
    meta: gone ? {} : parseMeta(row.metaJson),
    senderId: row.senderId,
    senderName: row.senderName,
    createdAt: row.createdAt.toISOString(),
    editedAt: row.editedAt?.toISOString() ?? null,
    deletedAt: row.deletedAt?.toISOString() ?? null,
    threadRootId: row.threadRootId,
    alsoInMain: row.alsoInMain,
    replyTo: quote
      ? {
          id: quote.id,
          seq: quote.seq,
          senderName: quote.senderName,
          preview: quote.deleted ? "Message deleted" : previewOf({ kind: quote.kind, body: quote.body, meta: parseMeta(quote.metaJson), senderName: quote.senderName, names: quote.names ?? [], fileName: quote.fileName }),
        }
      : row.replyToId
        ? { id: row.replyToId, seq: 0, senderName: "", preview: "A message from before you joined" }
        : null,
    replyCount: row.replyCount,
    lastReplyAt: row.lastReplyAt?.toISOString() ?? null,
    threadPeople: row.threadPeople ?? [],
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    pinnedAt: row.pinnedAt?.toISOString() ?? null,
    files: gone ? [] : (row.files ?? []).map(fileView),
    reactions: [...reactions.values()],
    mentions: gone ? [] : (row.mentions ?? []),
    saved: row.saved,
  };
}
