import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { documentType } from "@/lib/server/meetings/files";
import { closeTo } from "@/lib/server/people/visibility";
import { done, fail, type Result, type Viewer } from "./access";
import { later } from "./events";
import { presenceChanged } from "./presence";
import { storage } from "./storage";

/**
 * Profile pictures. The browser cuts them to a small square first, which
 * also removes what a camera writes into a photo, such as the place. They
 * are seen by the same people who see somebody's presence.
 */

export const MAX_PHOTO_BYTES = 1024 * 1024;
const TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
const NO_PHOTO = fail("not-found", "There is no picture.");

/** Whom a person may see: themselves, colleagues, connections, and people they share a conversation with. */
export const visibleTo = closeTo;

/** The end of the key changes with every picture, so browsers may keep each for long. */
const versionOf = (storageKey: string) => /([0-9a-f]{12})\.[a-z]+$/.exec(storageKey)?.[1] ?? "0";

/** The code may be running before its migration. */
const noTable = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2021";

/** Addresses of the pictures of people the caller has already been allowed to see. */
export async function photosOf(userIds: string[]): Promise<Map<string, string>> {
  try {
    const rows = await prisma.personPhoto.findMany({ where: { userId: { in: userIds } }, select: { userId: true, storageKey: true } });
    return new Map(rows.map((row) => [row.userId, `/api/communicate/people/${row.userId}/photo?v=${versionOf(row.storageKey)}`]));
  } catch (error) {
    // Then people have initials.
    if (noTable(error)) return new Map();
    throw error;
  }
}

export async function openPhoto(viewer: Viewer, userId: string): Promise<Result<{ link: string; mimeType: string; version: string }>> {
  const seen = await prisma.user.findFirst({ where: { AND: [{ id: userId }, visibleTo(viewer.id)] }, select: { id: true } });
  const photo = seen && (await prisma.personPhoto.findUnique({ where: { userId } }));
  if (!photo) return NO_PHOTO;
  return done({ link: await storage().link(photo.storageKey, 60), mimeType: photo.mimeType, version: versionOf(photo.storageKey) });
}

export async function setPhoto(viewer: Viewer, bytes: Uint8Array, claimed: string): Promise<Result<{ photo: string }>> {
  const extension = Object.hasOwn(TYPES, claimed) ? TYPES[claimed]! : null;
  if (!extension) return fail("invalid", "Choose a PNG, JPEG or WebP picture.");
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return fail("invalid", "The picture is too large.");
  // What it is, not what it says it is.
  if (documentType(`photo.${extension}`, bytes.subarray(0, 4096))?.mimeType !== claimed) return fail("invalid", "This isn't a picture that can be used.");
  let before: { storageKey: string } | null;
  try {
    before = await prisma.personPhoto.findUnique({ where: { userId: viewer.id }, select: { storageKey: true } });
  } catch (error) {
    if (noTable(error)) return fail("unavailable", "Pictures aren't switched on yet. The database has to be updated first.");
    throw error;
  }
  const storageKey = `people/${viewer.id}/${randomUUID().replace(/-/g, "").slice(0, 12)}.${extension}`;
  try {
    await storage().put(storageKey, bytes, claimed);
  } catch (error) {
    console.error("[communicate] storage", error instanceof Error ? error.message : error);
    return fail("unavailable", "File storage can't be reached. Try again in a moment.");
  }
  await prisma.personPhoto.upsert({ where: { userId: viewer.id }, create: { userId: viewer.id, storageKey, mimeType: claimed }, update: { storageKey, mimeType: claimed } });
  later(async () => {
    await presenceChanged(viewer.id);
    if (before) await storage().remove([before.storageKey]);
  });
  return done({ photo: (await photosOf([viewer.id])).get(viewer.id)! });
}

export async function removePhoto(viewer: Viewer): Promise<Result> {
  const before = await prisma.personPhoto.findUnique({ where: { userId: viewer.id }, select: { storageKey: true } });
  if (!before) return done(undefined);
  await prisma.personPhoto.deleteMany({ where: { userId: viewer.id } });
  later(async () => {
    await presenceChanged(viewer.id);
    await storage().remove([before.storageKey]);
  });
  return done(undefined);
}
