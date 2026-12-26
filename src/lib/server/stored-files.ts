import { storage } from "@/lib/server/communicate/storage";
import { prisma } from "@/lib/server/db";
import { draftFileKeys } from "@/lib/server/inbox/draft-files";
import { deleteFile } from "@/lib/server/meetings/files";

/**
 * Files whose rows disappear with an organization or an account. The database
 * removes the rows by itself, but not what lies in Storage: note the names
 * before deleting, and remove the files afterwards.
 */

export interface StoredFiles {
  objects: string[];
  recordings: string[];
  documents: string[];
}

const names = (rows: (string | null | undefined)[]) => rows.filter((name): name is string => Boolean(name));

/** `userId` adds a person's photo and the files of meetings they organized elsewhere. */
export async function filesOf({ organizationIds, userId }: { organizationIds: string[]; userId?: string }): Promise<StoredFiles> {
  const within = { organizationId: { in: organizationIds } };
  const meetings = userId ? { OR: [{ userId }, within] } : within;
  const [photo, logos, chatFiles, recordings, documents, mailFiles] = await Promise.all([
    userId ? prisma.personPhoto.findUnique({ where: { userId }, select: { storageKey: true } }) : null,
    prisma.organizationProfile.findMany({ where: { ...within, logoKey: { not: null } }, select: { logoKey: true } }),
    prisma.chatFile.findMany({ where: { conversation: within, removedAt: null }, select: { storageKey: true } }),
    prisma.meetingRecording.findMany({ where: { storagePath: { not: null }, meetingRoom: { meetingRecord: meetings } }, select: { storagePath: true } }),
    prisma.meetingDocument.findMany({ where: { storageKey: { not: null }, meetingRecord: meetings }, select: { storageKey: true } }),
    userId ? draftFileKeys({ userId }) : [],
  ]);
  return {
    objects: names([photo?.storageKey, ...logos.map((row) => row.logoKey), ...chatFiles.map((row) => row.storageKey), ...mailFiles]),
    recordings: names(recordings.map((row) => row.storagePath)),
    documents: names(documents.map((row) => row.storageKey)),
  };
}

/** The rows are gone already, so what fails is logged and the rest goes on. */
export async function removeFiles(files: StoredFiles): Promise<void> {
  const quietly = (what: string, work: Promise<unknown>) => work.catch((error) => console.error(`[files] ${what}`, error instanceof Error ? error.message : "failed"));
  // Storage takes at most a thousand names at once.
  for (let at = 0; at < files.objects.length; at += 500) await quietly("objects", storage().remove(files.objects.slice(at, at + 500)));
  for (const name of files.recordings) await quietly("recording", deleteFile("recordings", name));
  for (const name of files.documents) await quietly("document", deleteFile("meeting-documents", name));
}
