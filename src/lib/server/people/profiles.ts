import type { PersonProfile } from "@prisma/client";
import { z } from "zod";
import { cleanHandle, handleFrom, handleProblem } from "@/lib/people/identity";
import { writeAudit } from "@/lib/server/audit";
import { presenceChanged } from "@/lib/server/communicate/presence";
import { prisma } from "@/lib/server/db";
import { isUniqueViolation } from "./contacts";
import { fail, normalizeEmail, normalizeWebsite, type Result } from "./model";

/** What registered people say about themselves, and the addresses they proved to own. */

/** Everybody has a profile with a username; whoever has none yet gets one here. */
export async function profilesOf(userIds: string[]): Promise<Map<string, PersonProfile>> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return new Map();
  const rows = await prisma.personProfile.findMany({ where: { userId: { in: ids } } });
  const known = new Map(rows.map((row) => [row.userId, row]));
  const missing = ids.filter((id) => !known.has(id));
  if (missing.length > 0) {
    const people = await prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, name: true } });
    for (const person of people) known.set(person.id, await createProfile(person));
  }
  return known;
}

async function createProfile(person: { id: string; name: string }): Promise<PersonProfile> {
  const base = handleFrom(person.name);
  const similar = await prisma.personProfile.findMany({ where: { handle: { startsWith: base } }, select: { handle: true } });
  const taken = new Set(similar.map((row) => row.handle));
  let handle = base;
  for (let n = 2; taken.has(handle); n += 1) handle = `${base}-${n}`;
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.personProfile.create({ data: { userId: person.id, handle } });
    } catch (error) {
      if (!isUniqueViolation(error) || attempt > 4) throw error;
      // Made by a request at the same time, or somebody else took the name.
      const made = await prisma.personProfile.findUnique({ where: { userId: person.id } });
      if (made) return made;
      handle = `${base}-${Math.floor(1000 + Math.random() * 9000)}`;
    }
  }
}

/* ─── One's own profile ─────────────────────────────────────────────────── */

const text = (max: number) => z.string().trim().max(max);

export const profileSchema = z.object({
  name: text(120).min(1, "Enter your name.").optional(),
  handle: text(31).optional(),
  preferredName: text(60).optional(),
  headline: text(140).optional(),
  bio: text(1000).optional(),
  title: text(120).optional(),
  organizationName: text(160).optional(),
  location: text(120).optional(),
  website: text(300).refine((value) => value === "" || normalizeWebsite(value) !== null, "Enter a web address like example.com.").optional(),
  phone: text(40).optional(),
  aboutAudience: z.enum(["public", "organization", "connections", "private"]).optional(),
  // Colleagues see each other's address in the list of members, so nothing stricter would be true.
  emailAudience: z.enum(["public", "organization"]).optional(),
  phoneAudience: z.enum(["public", "organization", "connections", "private"]).optional(),
  discoverable: z.boolean().optional(),
});
export type ProfileInput = z.output<typeof profileSchema>;

export interface OwnProfile {
  name: string;
  email: string;
  handle: string;
  preferredName: string;
  headline: string;
  bio: string;
  title: string;
  organizationName: string;
  location: string;
  website: string;
  phone: string;
  aboutAudience: "public" | "organization" | "connections" | "private";
  emailAudience: "public" | "organization";
  phoneAudience: "public" | "organization" | "connections" | "private";
  discoverable: boolean;
  /** Addresses proved by connecting their mailbox. */
  addresses: { value: string; provider: string; matchable: boolean }[];
}

export async function getOwnProfile(user: { id: string; email: string; name: string }): Promise<OwnProfile> {
  await syncOwnAddresses(user.id);
  const [profiles, addresses] = await Promise.all([
    profilesOf([user.id]),
    prisma.personIdentity.findMany({ where: { userId: user.id, value: { not: normalizeEmail(user.email) } }, orderBy: { verifiedAt: "asc" }, select: { value: true, provider: true, matchable: true } }),
  ]);
  const row = profiles.get(user.id)!;
  return {
    name: user.name,
    email: user.email,
    handle: row.handle,
    preferredName: row.preferredName ?? "",
    headline: row.headline ?? "",
    bio: row.bio ?? "",
    title: row.title ?? "",
    organizationName: row.organizationName ?? "",
    location: row.location ?? "",
    website: row.website ?? "",
    phone: row.phone ?? "",
    aboutAudience: row.aboutAudience as OwnProfile["aboutAudience"],
    emailAudience: row.emailAudience === "public" ? "public" : "organization",
    phoneAudience: row.phoneAudience as OwnProfile["phoneAudience"],
    discoverable: row.discoverable,
    addresses,
  };
}

export async function saveOwnProfile(user: { id: string; name: string }, input: ProfileInput): Promise<Result> {
  const { name, handle: rawHandle, ...rest } = input;
  await profilesOf([user.id]);
  const handle = rawHandle === undefined ? undefined : cleanHandle(rawHandle);
  if (handle !== undefined) {
    const problem = handleProblem(handle);
    if (problem) return fail("invalid", problem);
  }
  const data = Object.fromEntries(
    Object.entries(rest)
      .filter(([, value]) => value !== undefined)
      .map(([key, value]) => [key, key === "website" ? normalizeWebsite(String(value)) : value === "" ? null : value]),
  );
  try {
    await prisma.$transaction([
      prisma.personProfile.update({ where: { userId: user.id }, data: { ...data, ...(handle !== undefined ? { handle } : {}) } }),
      ...(name !== undefined && name !== user.name ? [prisma.user.update({ where: { id: user.id }, data: { name } })] : []),
    ]);
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", "This username is taken.");
    throw error;
  }
  await writeAudit({ userId: user.id, action: "profile.update", targetType: "user", targetId: user.id, metadata: { fields: Object.keys(input) } });
  // Whoever has them on screen reads the new name with the next look.
  if (name !== undefined && name !== user.name) await presenceChanged(user.id).catch(() => undefined);
  return { ok: true };
}

/**
 * A mailbox connected through Google or Microsoft proves its address. It is
 * only used to recognize the person once they say so. Sample mailboxes prove
 * nothing.
 */
export async function syncOwnAddresses(userId: string): Promise<void> {
  const [accounts, rows] = await Promise.all([
    prisma.connectedAccount.findMany({ where: { userId, isDevelopment: false, provider: { in: ["gmail", "outlook"] }, status: { not: "disconnected" } }, select: { id: true, provider: true, emailAddress: true } }),
    prisma.personIdentity.findMany({ where: { userId } }),
  ]);
  const proven = new Map(accounts.map((account) => [normalizeEmail(account.emailAddress), account]));
  const gone = rows.filter((row) => !proven.has(row.value)).map((row) => row.id);
  const fresh = [...proven].filter(([value]) => !rows.some((row) => row.value === value));
  if (gone.length > 0) await prisma.personIdentity.deleteMany({ where: { id: { in: gone } } });
  if (fresh.length > 0) {
    await prisma.personIdentity.createMany({ skipDuplicates: true, data: fresh.map(([value, account]) => ({ userId, value, provider: account.provider, accountId: account.id })) });
  }
}

export async function setAddressMatchable(userId: string, value: string, matchable: boolean): Promise<Result> {
  await syncOwnAddresses(userId);
  const address = normalizeEmail(value);
  if (matchable && (await prisma.user.count({ where: { email: address, id: { not: userId } } })) > 0) return fail("conflict", "This address can't be used to recognize you.");
  try {
    const { count } = await prisma.personIdentity.updateMany({ where: { userId, value: address }, data: { matchable } });
    if (count === 0) return fail("not-found", "This address isn't connected anymore.");
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", "This address can't be used to recognize you.");
    throw error;
  }
  await writeAudit({ userId, action: "profile.address", targetType: "user", targetId: userId, metadata: { matchable } });
  return { ok: true };
}
