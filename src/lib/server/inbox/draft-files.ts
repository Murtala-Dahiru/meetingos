import { randomUUID } from "node:crypto";
import { formatBytes } from "@/lib/inbox/model";
import type { OutgoingAttachment } from "@/lib/inbox/providers/types";
import { promisedType } from "@/lib/server/communicate/files";
import { storage } from "@/lib/server/communicate/storage";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { mapLimited } from "@/lib/server/inbox/providers/http";
import { cleanFileName } from "@/lib/server/meetings/files";

/**
 * Files added to a message that is being written.
 *
 * The browser uploads straight to private storage, because a hosted function
 * takes no more than 4.5 MB in one request. The server gives the permit,
 * checks what arrived, reads it again when the message is sent, and removes
 * it once the provider has it.
 */

/** Gmail and Outlook stop at 25 MB, and encoding makes files a third larger. */
export const MAX_ATTACHMENTS_BYTES = 18 * 1024 * 1024;
const MAX_FILES = 25;
const EDITABLE = ["draft", "scheduled", "failed"];

type FileResult<T = undefined> = { ok: true; data: T } | { ok: false; status: number; message: string };
const refuse = (status: number, message: string): FileResult<never> => ({ ok: false, status, message });
const NOT_FOUND = refuse(404, "This draft or file doesn't exist anymore.");

/** What the message says about itself changes, so a planned time no longer counts. */
const unschedule = (draftId: string) =>
  prisma.draft.updateMany({ where: { id: draftId, state: "scheduled" }, data: { state: "draft", scheduledAt: null } });

export async function beginDraftFile(
  userId: string,
  draftId: string,
  input: { fileName: string; sizeBytes: number },
): Promise<FileResult<{ fileId: string; uploadUrl: string; contentType: string }>> {
  const draft = await prisma.draft.findFirst({
    where: { id: draftId, userId, state: { in: EDITABLE } },
    select: { id: true, files: { select: { sizeBytes: true } } },
  });
  if (!draft) return NOT_FOUND;
  const fileName = cleanFileName(input.fileName);
  if (input.sizeBytes < 1) return refuse(400, `${fileName} is empty.`);
  const total = draft.files.reduce((sum, file) => sum + file.sizeBytes, input.sizeBytes);
  if (total > MAX_ATTACHMENTS_BYTES) return refuse(400, `The files of a message can have up to ${formatBytes(MAX_ATTACHMENTS_BYTES)} together.`);
  if (draft.files.length >= MAX_FILES) return refuse(400, `A message can have up to ${MAX_FILES} files.`);

  const id = randomUUID();
  const storageKey = `mail/${userId}/${id}`;
  const contentType = (promisedType(fileName) ?? "application/octet-stream").split(";")[0]!;
  let uploadUrl: string;
  try {
    uploadUrl = await storage().permitUpload(storageKey);
  } catch (error) {
    console.error("[inbox-files] storage", error instanceof Error ? error.name : "failed");
    return refuse(503, "File storage can't be reached. Try again in a moment.");
  }
  await prisma.draftFile.create({ data: { id, draftId, fileName, mimeType: contentType, sizeBytes: input.sizeBytes, storageKey } });
  await unschedule(draftId);
  return { ok: true, data: { fileId: id, uploadUrl, contentType } };
}

/** Looks at what really arrived. More than was announced is thrown away. */
export async function completeDraftFile(userId: string, fileId: string): Promise<FileResult> {
  const file = await prisma.draftFile.findFirst({ where: { id: fileId, draft: { userId } } });
  if (!file) return NOT_FOUND;
  if (file.ready) return { ok: true, data: undefined };
  const found = await storage().inspect(file.storageKey).catch(() => null);
  if (!found) return refuse(409, `${file.fileName} didn't arrive. Add it again.`);
  if (found.size !== file.sizeBytes) {
    await discard([file]);
    return refuse(400, `${file.fileName} arrived incomplete. Add it again.`);
  }
  await prisma.draftFile.updateMany({ where: { id: file.id }, data: { ready: true } });
  return { ok: true, data: undefined };
}

export async function removeDraftFile(userId: string, fileId: string): Promise<FileResult> {
  const file = await prisma.draftFile.findFirst({ where: { id: fileId, draft: { userId, state: { in: EDITABLE } } } });
  if (!file) return NOT_FOUND;
  await discard([file]);
  await unschedule(file.draftId);
  return { ok: true, data: undefined };
}

/** Rows first: a row without its file would break sending, a file without its row only takes up room. */
async function discard(files: { id: string; storageKey: string }[]): Promise<void> {
  if (files.length === 0) return;
  await prisma.draftFile.deleteMany({ where: { id: { in: files.map((file) => file.id) } } });
  await removeObjects(files.map((file) => file.storageKey));
}

export async function removeObjects(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await storage().remove(keys).catch((error) => console.error("[inbox-files] remove", error instanceof Error ? error.name : "failed"));
}

/** Note these before rows disappear with their draft, mailbox or account. */
export async function draftFileKeys(where: { draftId?: string; connectedAccountId?: string; userId?: string }): Promise<string[]> {
  const { draftId, ...draft } = where;
  const rows = await prisma.draftFile.findMany({ where: { ...(draftId ? { draftId } : {}), draft }, select: { storageKey: true } });
  return rows.map((row) => row.storageKey);
}

export async function clearDraftFiles(draftId: string): Promise<void> {
  await discard(await prisma.draftFile.findMany({ where: { draftId }, select: { id: true, storageKey: true } }));
}

export async function readDraftFiles(draftId: string): Promise<OutgoingAttachment[]> {
  const files = await prisma.draftFile.findMany({ where: { draftId, ready: true }, orderBy: { createdAt: "asc" } });
  return mapLimited(files, 3, async (file) => {
    const content = await storage().read(file.storageKey).catch((cause: unknown) => {
      throw new ProviderError("rejected", `"${file.fileName}" couldn't be read from storage. Remove it and add it again.`, { cause });
    });
    return { filename: file.fileName, mimeType: file.mimeType, content };
  });
}

/** Uploads somebody began and never finished. */
export async function tidyDraftFiles(now = Date.now()): Promise<number> {
  const files = await prisma.draftFile.findMany({
    where: { ready: false, createdAt: { lt: new Date(now - 86_400_000) } },
    select: { id: true, storageKey: true },
    take: 500,
  });
  await discard(files);
  return files.length;
}
