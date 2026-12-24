/**
 * Calendar request context helpers — org scoping, scheduling preferences,
 * and contact resolution. Shared by queries, operations, and booking.
 */

import { prisma } from "@/lib/server/db";
import { randomKey } from "@/lib/server/crypto";

/**
 * Organization that new calendar records for `userId` belong to: the active
 * organization when `userId` is the signed-in requester (membership already
 * verified by getTenantContext), otherwise the user's personal workspace
 * (public booking pages, provider sync and other non-interactive paths).
 */
export async function getOrgId(userId: string): Promise<string | null> {
  try {
    const { getTenantContext } = await import("@/lib/server/tenant");
    const ctx = await getTenantContext();
    if (ctx && ctx.user.id === userId) return ctx.organization.id;
  } catch {
    // No request scope (tests, background work) — fall through.
  }
  const { personalOrganizationId } = await import("@/lib/server/tenant");
  return personalOrganizationId(userId);
}

/**
 * Loads (or lazily creates) the user's scheduling preferences, including a
 * guaranteed-unique public booking slug.
 */
export async function ensureSchedulingPreference(userId: string) {
  const existing = await prisma.schedulingPreference.findUnique({ where: { userId } });
  if (existing) return existing;

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new Error("User not found");

  const base = slugify(user.name || user.email.split("@")[0] || "me");
  let slug = base;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    try {
      return await prisma.schedulingPreference.create({
        data: {
          userId,
          timeZone: "UTC",
          bookingSlug: slug,
          bookingTitle: user.name,
          bookingHeading: `Book time with ${user.name}`,
        },
      });
    } catch (error) {
      // A concurrent request created this user's row first: use it.
      const raced = await prisma.schedulingPreference.findUnique({ where: { userId } });
      if (raced) return raced;
      // Only a booking-slug collision is worth retrying with a new suffix.
      if (!isUniqueViolation(error, "bookingSlug")) throw error;
      slug = `${base}-${randomKey(3).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 4)}`;
    }
  }
  throw new Error("Could not allocate a booking slug");
}

function isUniqueViolation(error: unknown, field: string): boolean {
  const e = error as { code?: string; meta?: { target?: unknown } };
  if (e?.code !== "P2002") return false;
  const target = e.meta?.target;
  return Array.isArray(target) ? target.includes(field) : String(target ?? "").includes(field);
}

function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "me"
  );
}

export interface KnownContact {
  id: string;
  name: string;
}

/** Resolves an email to the user's contact, creating one when unknown. */
export async function resolveOrCreateContact(
  userId: string,
  emailAddress: string,
  name?: string,
): Promise<KnownContact | null> {
  const email = emailAddress.trim().toLowerCase();
  if (!email.includes("@")) return null;
  // Any address of a contact counts, and a merged contact means its survivor.
  const known = await prisma.contact.findMany({
    where: { userId, OR: [{ emailAddress: email }, { identities: { some: { kind: "email", value: email } } }] },
    select: { id: true, name: true, mergedInto: { select: { id: true, name: true } } },
  });
  const existing = known.find((contact) => !contact.mergedInto) ?? known[0];
  if (existing) return existing.mergedInto ?? { id: existing.id, name: existing.name };
  return prisma.contact.create({
    data: { userId, emailAddress: email, name: name?.trim() || email.split("@")[0]!, source: "calendar" },
    select: { id: true, name: true },
  });
}

/** The user's default availability profile, if configured. */
export async function getDefaultAvailabilityProfile(userId: string) {
  return (
    (await prisma.availabilityProfile.findFirst({
      where: { userId, isDefault: true },
      include: { rules: true },
    })) ??
    (await prisma.availabilityProfile.findFirst({
      where: { userId },
      include: { rules: true },
      orderBy: { createdAt: "asc" },
    }))
  );
}

/** Time zone the calendar should display in: stored preference, else UTC. */
export async function getUserTimeZone(userId: string): Promise<string> {
  const preference = await prisma.schedulingPreference.findUnique({
    where: { userId },
    select: { timeZone: true },
  });
  return preference?.timeZone ?? "UTC";
}

/** Absolute address of a page, for mail and calendar files. Null when unknown. */
export function appUrl(path: string): string | null {
  const base = process.env.APP_URL;
  return base ? new URL(path, base).toString() : null;
}

/** Everyone starts with weekday office hours they can adjust. */
export async function ensureDefaultProfile(userId: string) {
  const existing = await getDefaultAvailabilityProfile(userId);
  if (existing) return existing;
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"availability-default:" + userId}))`;
    const raced = await tx.availabilityProfile.findFirst({ where: { userId }, include: { rules: true } });
    if (raced) return raced;
    return tx.availabilityProfile.create({
      data: {
        userId,
        name: "Working hours",
        isDefault: true,
        rules: { create: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })) },
      },
      include: { rules: true },
    });
  });
}

/** "20,5" → [20, 5]. Ignores anything that isn't a sensible number of minutes. */
export function parseReminderMinutes(value: string): number[] {
  const minutes = value
    .split(",")
    .filter((part) => part.trim() !== "")
    .map(Number)
    .filter((minute) => Number.isInteger(minute) && minute >= 0 && minute <= 20_160);
  return [...new Set(minutes)].slice(0, 5);
}
