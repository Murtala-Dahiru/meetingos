import { randomUUID } from "node:crypto";
import { Prisma, type ChatFile } from "@prisma/client";
import { formatBytes, type ChatFileView } from "@/lib/communicate/model";
import { prisma } from "@/lib/server/db";
import { cleanFileName, documentType } from "@/lib/server/meetings/files";
import { done, fail, loadAccess, NO_CONVERSATION, type Access, type Result, type Viewer } from "./access";
import { announce, eraseMessages } from "./messages";
import { storage } from "./storage";
import { fileView, previewKind } from "./view";
import { later } from "./events";

/**
 * Files in conversations.
 *
 * 1. The browser asks for a permit; name, size and quota are checked.
 * 2. It uploads straight to storage.
 * 3. It reports back, and the server looks at what really arrived: the size
 *    and the first bytes must match the name. Only then can it be sent.
 *
 * Files are not scanned for viruses: no scanner is connected. Types that
 * run when opened are refused.
 */

const NO_FILE = fail("not-found", "This file doesn't exist anymore, or you don't have access to it.");

const bytes = (offset: number, ...expected: number[]) => (head: Uint8Array) => expected.every((byte, index) => head[offset + index] === byte);
const ascii = (offset: number, text: string) => bytes(offset, ...[...text].map((char) => char.charCodeAt(0)));
const isoMedia = ascii(4, "ftyp");
const matroska = bytes(0, 0x1a, 0x45, 0xdf, 0xa3);
const plain = (head: Uint8Array) => !head.includes(0);

/** Beyond what meetings accept. */
const MORE_TYPES: Record<string, { mimeType: string; matches: (head: Uint8Array) => boolean }> = {
  mp4: { mimeType: "video/mp4", matches: isoMedia },
  mov: { mimeType: "video/quicktime", matches: isoMedia },
  webm: { mimeType: "video/webm", matches: matroska },
  m4a: { mimeType: "audio/mp4", matches: isoMedia },
  mp3: { mimeType: "audio/mpeg", matches: (head) => ascii(0, "ID3")(head) || (head[0] === 0xff && (head[1]! & 0xe0) === 0xe0) },
  ogg: { mimeType: "audio/ogg", matches: ascii(0, "OggS") },
  wav: { mimeType: "audio/wav", matches: (head) => ascii(0, "RIFF")(head) && ascii(8, "WAVE")(head) },
  weba: { mimeType: "audio/webm", matches: matroska },
  zip: { mimeType: "application/zip", matches: bytes(0, 0x50, 0x4b) },
  json: { mimeType: "application/json", matches: plain },
  log: { mimeType: "text/plain; charset=utf-8", matches: plain },
};

const extensionOf = (name: string) => /\.([A-Za-z0-9]{1,5})$/.exec(name)?.[1]?.toLowerCase() ?? "";

export function chatFileType(fileName: string, head: Uint8Array): { extension: string; mimeType: string } | null {
  const known = documentType(fileName, head);
  if (known) return known;
  const extension = extensionOf(fileName);
  const type = Object.hasOwn(MORE_TYPES, extension) ? MORE_TYPES[extension] : undefined;
  return type?.matches(head) ? { extension, mimeType: type.mimeType } : null;
}

const DOCUMENTS: Record<string, string> = {
  pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation", doc: "application/msword", xls: "application/vnd.ms-excel", ppt: "application/vnd.ms-powerpoint",
  txt: "text/plain; charset=utf-8", md: "text/plain; charset=utf-8", csv: "text/csv; charset=utf-8",
};
/** The type a name promises, before anything has arrived. */
export const promisedType = (fileName: string): string | null => {
  const extension = extensionOf(fileName);
  return Object.hasOwn(DOCUMENTS, extension) ? DOCUMENTS[extension]! : Object.hasOwn(MORE_TYPES, extension) ? MORE_TYPES[extension]!.mimeType : null;
};

export interface UploadInput {
  fileName: string;
  sizeBytes: number;
  purpose: "file" | "voice" | "image";
  width?: number;
  height?: number;
  durationMs?: number;
  waveform?: number[];
}

export interface UploadPermit {
  fileId: string;
  uploadUrl: string;
  /** Send the bytes with exactly this type. */
  contentType: string;
}

/** Files of an upload that was given up don't count for long. */
const DRAFT_HOURS = 24;

export async function usedBytes(organizationId: string): Promise<number> {
  const rows = await prisma.$queryRaw<{ total: bigint | null }[]>`
    SELECT SUM(f."sizeBytes")::bigint AS "total" FROM "ChatFile" f JOIN "ChatConversation" c ON c."id" = f."conversationId"
    WHERE c."organizationId" = ${organizationId} AND (f."status" = 'ready' OR (f."status" = 'pending' AND f."createdAt" > now() - ${DRAFT_HOURS} * interval '1 hour'))`;
  return Number(rows[0]?.total ?? 0);
}

export async function beginUpload(viewer: Viewer, conversationId: string, input: UploadInput): Promise<Result<UploadPermit>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  if (!access.can.react) return fail("forbidden", access.seat ? "This conversation is archived." : "Join this channel to add files.");
  if (input.purpose === "image" && !access.can.manage) return fail("forbidden", "Only admins can change the picture.");
  const fileName = cleanFileName(input.fileName);
  const contentType = promisedType(fileName);
  if (!contentType) return fail("invalid", `${fileName} can't be sent. Images, video, audio, PDF, Office, text and ZIP files can.`);
  if (input.purpose === "image" && !contentType.startsWith("image/")) return fail("invalid", "Choose a PNG, JPEG, GIF or WebP image.");
  if (input.sizeBytes < 1) return fail("invalid", `${fileName} is empty.`);
  const limit = (input.purpose === "image" ? 5 : access.policy.maxFileMb) * 1024 * 1024;
  if (input.sizeBytes > limit) return fail("invalid", `${fileName} is ${formatBytes(input.sizeBytes)}. Files here can have up to ${formatBytes(limit)}.`);
  if ((await usedBytes(access.organizationId)) + input.sizeBytes > access.policy.storageQuotaMb * 1024 * 1024) {
    return fail("invalid", `${access.organizationName} has used all of its ${formatBytes(access.policy.storageQuotaMb * 1024 * 1024)} for files.`);
  }
  const extension = extensionOf(fileName);
  const id = randomUUID();
  const storageKey = `${access.organizationId}/${conversationId}/${id}.${extension}`;
  let uploadUrl: string;
  try {
    uploadUrl = await storage().permitUpload(storageKey);
  } catch (error) {
    console.error("[communicate] storage", error instanceof Error ? error.message : error);
    return fail("unavailable", "File storage can't be reached. Try again in a moment.");
  }
  await prisma.chatFile.create({
    data: {
      id, conversationId, uploaderId: viewer.id, uploaderName: viewer.name, purpose: input.purpose, fileName, extension, storageKey,
      mimeType: contentType, sizeBytes: input.sizeBytes, width: input.width, height: input.height, durationMs: input.durationMs,
      waveformJson: JSON.stringify((input.waveform ?? []).slice(0, 80).map((level) => Math.max(0, Math.min(100, Math.round(level))))),
    },
  });
  return done({ fileId: id, uploadUrl, contentType });
}

export async function completeUpload(viewer: Viewer, fileId: string): Promise<Result<ChatFileView>> {
  const file = await prisma.chatFile.findFirst({ where: { id: fileId, uploaderId: viewer.id } });
  const access = file && (await loadAccess(viewer.id, file.conversationId));
  if (!file || !access?.seat) return NO_FILE;
  if (file.status === "ready") return done(toView(file));
  if (file.status !== "pending") return NO_FILE;
  let found: Awaited<ReturnType<ReturnType<typeof storage>["inspect"]>>;
  try {
    found = await storage().inspect(file.storageKey);
  } catch (error) {
    console.error("[communicate] storage", error instanceof Error ? error.message : error);
    return fail("unavailable", "File storage can't be reached. Try again in a moment.");
  }
  if (!found) return fail("invalid", `${file.fileName} didn't arrive. Try again.`);
  const type = chatFileType(file.fileName, found.head);
  const limit = access.policy.maxFileMb * 1024 * 1024;
  const base = (value: string) => value.split(";")[0]!.trim().toLowerCase();
  if (!type || found.size > limit || found.size !== file.sizeBytes || base(found.mimeType) !== base(file.mimeType)) {
    await prisma.chatFile.update({ where: { id: file.id }, data: { status: "rejected", removedAt: new Date() } });
    later(() => eraseStored([file.storageKey]));
    return fail("invalid", !type ? `${file.fileName} isn't the kind of file its name says.` : `${file.fileName} arrived damaged. Try again.`);
  }
  const updated = await prisma.chatFile.update({ where: { id: file.id }, data: { status: "ready" } });
  return done(toView(updated));
}

/** An attachment taken out before sending. */
export async function discardUpload(viewer: Viewer, fileId: string): Promise<Result> {
  const file = await prisma.chatFile.findFirst({ where: { id: fileId, uploaderId: viewer.id, messageId: null, purpose: { not: "image" } } });
  if (!file) return NO_FILE;
  await prisma.chatFile.delete({ where: { id: file.id } });
  later(() => eraseStored([file.storageKey]));
  return done(undefined);
}

const toView = (file: ChatFile) => fileView({ ...file, createdAt: file.createdAt.toISOString() });

/** The file, if this person may see the message that carries it. */
async function readable(viewer: Viewer, fileId: string): Promise<{ file: ChatFile; access: Access; seq: number | null } | null> {
  const file = await prisma.chatFile.findUnique({ where: { id: fileId }, include: { message: { select: { anchorSeq: true, seq: true, deletedAt: true } } } });
  if (!file || file.status !== "ready") return null;
  const access = await loadAccess(viewer.id, file.conversationId);
  if (!access) return null;
  if (file.message) {
    if (file.message.deletedAt || file.message.anchorSeq <= access.historyFromSeq) return null;
  } else if (file.purpose !== "image" && file.uploaderId !== viewer.id) return null;
  return { file, access, seq: file.message?.seq ?? null };
}

/** A link that works for a minute, or for as long as a video may be watched. */
export async function openFile(viewer: Viewer, fileId: string, download: boolean): Promise<Result<string>> {
  const found = await readable(viewer, fileId);
  if (!found) return NO_FILE;
  const { file } = found;
  const inline = !download && previewKind(file.mimeType) !== null;
  const seconds = inline && /^(audio|video)\//.test(file.mimeType) ? 3600 : 60;
  try {
    return done(await storage().link(file.storageKey, seconds, inline ? undefined : file.fileName));
  } catch (error) {
    console.error("[communicate] storage", error instanceof Error ? error.message : error);
    return fail("unavailable", "File storage can't be reached. Try again in a moment.");
  }
}

export interface FileEntry extends ChatFileView {
  messageId: string;
  seq: number;
  threadRootId: string | null;
  mine: boolean;
}

export async function listFiles(viewer: Viewer, conversationId: string, query: { kind?: "media" | "documents" | "audio"; before?: Date }): Promise<Result<{ files: FileEntry[]; hasMore: boolean }>> {
  const access = await loadAccess(viewer.id, conversationId);
  if (!access) return NO_CONVERSATION;
  const kind =
    query.kind === "media" ? { OR: [{ mimeType: { startsWith: "image/" } }, { mimeType: { startsWith: "video/" } }] }
    : query.kind === "audio" ? { mimeType: { startsWith: "audio/" } }
    : query.kind === "documents" ? { NOT: [{ mimeType: { startsWith: "image/" } }, { mimeType: { startsWith: "video/" } }, { mimeType: { startsWith: "audio/" } }] }
    : {};
  const rows = await prisma.chatFile.findMany({
    where: { conversationId, status: "ready", message: { deletedAt: null, anchorSeq: { gt: access.historyFromSeq } }, ...kind, ...(query.before ? { createdAt: { lt: query.before } } : {}) },
    include: { message: { select: { id: true, seq: true, threadRootId: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 31,
  });
  return done({
    files: rows.slice(0, 30).map((row) => ({ ...toView(row), messageId: row.message!.id, seq: row.message!.seq, threadRootId: row.message!.threadRootId, mine: row.uploaderId === viewer.id })),
    hasMore: rows.length > 30,
  });
}

/** Takes one file back. A message that was only this file goes with it. */
export async function removeFile(viewer: Viewer, fileId: string): Promise<Result> {
  const found = await readable(viewer, fileId);
  if (!found || !found.file.messageId) return NO_FILE;
  const { file, access } = found;
  if (!access.seat) return NO_FILE;
  if (file.uploaderId !== viewer.id && !access.can.deleteAny) return fail("forbidden", "Only the person who sent it, or an admin, can remove a file.");
  const message = await prisma.chatMessage.findUniqueOrThrow({ where: { id: file.messageId! }, select: { id: true, body: true, files: { where: { status: "ready" }, select: { id: true } } } });
  let revision: number;
  if (!message.body && message.files.length <= 1) revision = await eraseMessages(file.conversationId, [message.id], viewer.id);
  else {
    await prisma.chatFile.update({ where: { id: file.id }, data: { status: "removed", removedAt: new Date(), fileName: "Removed file" } });
    const rows = await prisma.$queryRaw<{ revision: number }[]>(Prisma.sql`
      WITH conv AS (UPDATE "ChatConversation" SET "revision" = "revision" + 1 WHERE "id" = ${file.conversationId} RETURNING "revision")
      UPDATE "ChatMessage" m SET "revision" = conv."revision" FROM conv WHERE m."id" = ${message.id} RETURNING m."revision"`);
    revision = rows[0]?.revision ?? 0;
    later(() => eraseStored([file.storageKey]));
  }
  later(() => announce(file.conversationId, revision));
  return done(undefined);
}

/** Forwarded files are copies: deleting the original doesn't break them, nor the other way round. */
export async function copyFiles(files: ChatFile[], conversationId: string, viewer: Viewer): Promise<Result<string[]>> {
  if (files.length === 0) return done([]);
  const target = await loadAccess(viewer.id, conversationId);
  if (!target?.can.react) return NO_CONVERSATION;
  const size = files.reduce((sum, file) => sum + file.sizeBytes, 0);
  if ((await usedBytes(target.organizationId)) + size > target.policy.storageQuotaMb * 1024 * 1024) return fail("invalid", `${target.organizationName} has no room left for these files.`);
  const copies = files.map((file) => {
    const id = randomUUID();
    return { from: file.storageKey, row: { id, conversationId, uploaderId: viewer.id, uploaderName: viewer.name, purpose: file.purpose, fileName: file.fileName, extension: file.extension, mimeType: file.mimeType, sizeBytes: file.sizeBytes, storageKey: `${target.organizationId}/${conversationId}/${id}.${file.extension}`, status: "ready", width: file.width, height: file.height, durationMs: file.durationMs, waveformJson: file.waveformJson } };
  });
  try {
    await Promise.all(copies.map((copy) => storage().copy(copy.from, copy.row.storageKey)));
  } catch (error) {
    console.error("[communicate] storage", error instanceof Error ? error.message : error);
    return fail("unavailable", "The files couldn't be copied. Try again.");
  }
  await prisma.chatFile.createMany({ data: copies.map((copy) => copy.row) });
  return done(copies.map((copy) => copy.row.id));
}

/** Failing here leaves the row marked; the scheduler tries again. */
export async function eraseStored(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await storage().remove(keys);
  await prisma.chatFile.updateMany({ where: { storageKey: { in: keys }, status: { in: ["removed", "rejected"] } }, data: { sizeBytes: 0 } });
}

/** Uploads nobody finished or sent, and removed files whose bytes are still there. */
export async function clearFiles(now = new Date(), limit = 200): Promise<number> {
  const old = new Date(now.getTime() - DRAFT_HOURS * 3_600_000);
  const images = await prisma.chatConversation.findMany({ where: { imageFileId: { not: null } }, select: { imageFileId: true } });
  const drafts = await prisma.chatFile.findMany({ where: { messageId: null, createdAt: { lt: old }, id: { notIn: images.map((row) => row.imageFileId!) } }, select: { id: true, storageKey: true }, take: limit });
  if (drafts.length) {
    await storage().remove(drafts.map((file) => file.storageKey));
    await prisma.chatFile.deleteMany({ where: { id: { in: drafts.map((file) => file.id) }, messageId: null } });
  }
  const left = await prisma.chatFile.findMany({ where: { status: { in: ["removed", "rejected"] }, sizeBytes: { gt: 0 } }, select: { storageKey: true }, take: limit });
  await eraseStored(left.map((file) => file.storageKey));
  return drafts.length + left.length;
}
