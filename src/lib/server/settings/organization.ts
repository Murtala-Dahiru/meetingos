import { randomUUID } from "node:crypto";
import { z } from "zod";
import { isTimeZone } from "@/lib/calendar/tz";
import { organizationTypes } from "@/lib/config";
import { writeAudit } from "@/lib/server/audit";
import { MAX_PHOTO_BYTES } from "@/lib/server/communicate/photos";
import { storage } from "@/lib/server/communicate/storage";
import { prisma } from "@/lib/server/db";
import { documentType } from "@/lib/server/meetings/files";
import type { OrgResult } from "@/lib/server/orgs/service";
import { normalizeWebsite } from "@/lib/server/people/model";
import { can, getMembership, type OrgMembership } from "@/lib/server/tenant";
import type { OrgProfileView } from "@/lib/settings/model";
import { noTable } from "./preferences";

/** What an organization says about itself. Members see it, owners and admins write it. */

const text = (max: number) => z.string().trim().max(max);
export const orgProfilePatch = z
  .object({
    type: z.union([z.literal(""), z.enum(organizationTypes as unknown as [string, ...string[]])]),
    description: text(600),
    website: text(300).refine((value) => value === "" || normalizeWebsite(value) !== null, "Enter a web address like example.com."),
    country: z.string().regex(/^([A-Z]{2})?$/, "Choose a country."),
    timeZone: z.string().max(64).refine((value) => value === "" || isTimeZone(value), "Choose a time zone."),
  })
  .partial()
  .strict();

const notFound = { ok: false as const, code: "not-found" as const, message: "Organization not found." };
const TYPES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png" };
const versionOf = (key: string) => /([0-9a-f]{12})\.[a-z]+$/.exec(key)?.[1] ?? "0";
const logoUrl = (organizationId: string, key: string | null | undefined) => (key ? `/api/orgs/${organizationId}/logo?v=${versionOf(key)}` : null);

async function editor(actorId: string, organizationId: string, action: string): Promise<OrgResult<OrgMembership>> {
  const membership = await getMembership(actorId, organizationId);
  if (!membership) return notFound;
  if (can(membership.role, "org.rename")) return { ok: true, data: membership };
  await writeAudit({ userId: actorId, organizationId, action, outcome: "denied" });
  return { ok: false, code: "forbidden", message: "Only owners and admins can change this." };
}

export async function getOrgProfile(viewerId: string, organizationId: string): Promise<OrgResult<OrgProfileView>> {
  if (!(await getMembership(viewerId, organizationId))) return notFound;
  const row = await prisma.organizationProfile.findUnique({ where: { organizationId } });
  return { ok: true, data: { type: row?.type ?? "", description: row?.description ?? "", website: row?.website ?? "", country: row?.country ?? "", timeZone: row?.timeZone ?? "", logo: logoUrl(organizationId, row?.logoKey) } };
}

export async function saveOrgProfile(actorId: string, organizationId: string, change: z.output<typeof orgProfilePatch>): Promise<OrgResult<OrgProfileView>> {
  const allowed = await editor(actorId, organizationId, "org.profile.update");
  if (!allowed.ok) return allowed;
  const data = { ...change, ...(change.website ? { website: normalizeWebsite(change.website)! } : {}) };
  await prisma.organizationProfile.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
  await writeAudit({ userId: actorId, organizationId, action: "org.profile.update", targetType: "organization", targetId: organizationId, metadata: { fields: Object.keys(change) } });
  return getOrgProfile(actorId, organizationId);
}

export async function setLogo(actorId: string, organizationId: string, bytes: Uint8Array, claimed: string): Promise<OrgResult<{ logo: string | null }>> {
  const allowed = await editor(actorId, organizationId, "org.logo.update");
  if (!allowed.ok) return allowed;
  const extension = Object.hasOwn(TYPES, claimed) ? TYPES[claimed]! : null;
  if (!extension) return { ok: false, code: "invalid", message: "Choose a PNG, JPEG or WebP picture." };
  if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) return { ok: false, code: "invalid", message: "The picture is too large." };
  // What it is, not what it says it is.
  if (documentType(`logo.${extension}`, bytes.subarray(0, 4096))?.mimeType !== claimed) return { ok: false, code: "invalid", message: "This isn't a picture that can be used." };
  const before = await prisma.organizationProfile.findUnique({ where: { organizationId }, select: { logoKey: true } });
  const logoKey = `organizations/${organizationId}/${randomUUID().replace(/-/g, "").slice(0, 12)}.${extension}`;
  try {
    await storage().put(logoKey, bytes, claimed);
  } catch (error) {
    console.error("[settings] logo storage", error instanceof Error ? error.message : error);
    return { ok: false, code: "conflict", message: "File storage can't be reached. Try again in a moment." };
  }
  const data = { logoKey, logoMimeType: claimed };
  await prisma.organizationProfile.upsert({ where: { organizationId }, create: { organizationId, ...data }, update: data });
  if (before?.logoKey) await storage().remove([before.logoKey]).catch(() => undefined);
  await writeAudit({ userId: actorId, organizationId, action: "org.logo.update", targetType: "organization", targetId: organizationId });
  return { ok: true, data: { logo: logoUrl(organizationId, logoKey) } };
}

export async function removeLogo(actorId: string, organizationId: string): Promise<OrgResult<{ logo: null }>> {
  const allowed = await editor(actorId, organizationId, "org.logo.update");
  if (!allowed.ok) return allowed;
  const before = await prisma.organizationProfile.findUnique({ where: { organizationId }, select: { logoKey: true } });
  if (before?.logoKey) {
    await prisma.organizationProfile.update({ where: { organizationId }, data: { logoKey: null, logoMimeType: null } });
    await storage().remove([before.logoKey]).catch(() => undefined);
    await writeAudit({ userId: actorId, organizationId, action: "org.logo.remove", targetType: "organization", targetId: organizationId });
  }
  return { ok: true, data: { logo: null } };
}

export async function openLogo(viewerId: string, organizationId: string): Promise<{ link: string; mimeType: string; version: string } | null> {
  if (!(await getMembership(viewerId, organizationId))) return null;
  const row = await prisma.organizationProfile.findUnique({ where: { organizationId }, select: { logoKey: true, logoMimeType: true } });
  return row?.logoKey && row.logoMimeType ? { link: await storage().link(row.logoKey, 60), mimeType: row.logoMimeType, version: versionOf(row.logoKey) } : null;
}

/** Logos of organizations the caller is known to belong to. */
export async function logosOf(organizationIds: string[]): Promise<Record<string, string>> {
  const rows = await prisma.organizationProfile.findMany({ where: { organizationId: { in: organizationIds }, logoKey: { not: null } }, select: { organizationId: true, logoKey: true } }).catch((error) => {
    if (noTable(error)) return [];
    throw error;
  });
  return Object.fromEntries(rows.map((row) => [row.organizationId, logoUrl(row.organizationId, row.logoKey)!]));
}
