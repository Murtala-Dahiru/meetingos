import { prisma } from "@/lib/server/db";
import { isUniqueViolation } from "./contacts";
import { fail, labelKey, type Result } from "./model";

/** The user's own tags, for people and organizations alike. */

const TAKEN = "You already have a tag with this name.";

export async function createTag(userId: string, input: { label: string; colorToken: string }): Promise<Result<{ tag: { id: string; label: string; colorToken: string } }>> {
  try {
    const tag = await prisma.contactTag.create({ data: { userId, ...input, labelKey: labelKey(input.label) }, select: { id: true, label: true, colorToken: true } });
    return { ok: true, tag };
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", TAKEN);
    throw error;
  }
}

export async function updateTag(userId: string, id: string, input: { label: string; colorToken: string }): Promise<Result> {
  try {
    const { count } = await prisma.contactTag.updateMany({ where: { id, userId }, data: { ...input, labelKey: labelKey(input.label) } });
    return count === 0 ? fail("not-found", "Tag not found.") : { ok: true };
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", TAKEN);
    throw error;
  }
}

export async function deleteTag(userId: string, id: string): Promise<Result> {
  const { count } = await prisma.contactTag.deleteMany({ where: { id, userId } });
  return count === 0 ? fail("not-found", "Tag not found.") : { ok: true };
}
