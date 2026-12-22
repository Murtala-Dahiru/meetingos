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

/** Resolves an email to the user's contact, creating one when unknown. */
export async function resolveOrCreateContact(
  userId: string,
  emailAddress: string,
  name?: string,
): Promise<string | null> {
  const email = emailAddress.trim().toLowerCase();
  if (!email.includes("@")) return null;
  const existing = await prisma.contact.findUnique({
    where: { userId_emailAddress: { userId, emailAddress: email } },
    select: { id: true },
  });
  if (existing) return existing.id;
  const created = await prisma.contact.create({
    data: { userId, emailAddress: email, name: name?.trim() || email.split("@")[0]! },
    select: { id: true },
  });
  return created.id;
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
