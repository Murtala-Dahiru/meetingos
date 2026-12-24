import type { MeetingType, Prisma } from "@prisma/client";
import { timingSafeEqual } from "node:crypto";
import { decryptSecret } from "@/lib/server/crypto";

/** Who may use a booking link right now. A meeting type is one booking link. */

type LinkRow = Pick<MeetingType, "isActive" | "archivedAt" | "expiresAt" | "visibility" | "accessCodeCipher">;

export const isOpen = (type: LinkRow, now = new Date()) => type.isActive && !type.archivedAt && (!type.expiresAt || type.expiresAt > now);

/** What an organization's link needs besides its own row: the rules, and whether its host still belongs. */
export const linkInclude = (hostId: string) =>
  ({
    organization: { select: { name: true, bookingPolicy: true, memberships: { where: { userId: hostId }, select: { id: true } } } },
  }) satisfies Prisma.MeetingTypeInclude;
export type LinkWithRules = Prisma.MeetingTypeGetPayload<{ include: ReturnType<typeof linkInclude> }>;

/** Open, and for an organization's link: its host is still a member. */
export const takesBookings = (type: LinkRow & Pick<LinkWithRules, "organizationId" | "organization">, now = new Date()) =>
  isOpen(type, now) && (type.organizationId === null || Boolean(type.organization?.memberships.length));

/** Guests wait to be let in when the link or the organization says so. */
export const waitsForHost = (type: { waitingRoom: boolean; organization: { bookingPolicy: { requireWaitingRoom: boolean } | null } | null }) => type.waitingRoom || Boolean(type.organization?.bookingPolicy?.requireWaitingRoom);

/** True for links that need no code, and for the right code. */
export function codeAccepted(type: LinkRow, code: string | undefined): boolean {
  if (type.visibility !== "restricted") return true;
  const expected = type.accessCodeCipher ? decryptSecret(type.accessCodeCipher) : null;
  if (!expected || !code) return false;
  const [a, b] = [Buffer.from(expected.trim().toLowerCase()), Buffer.from(code.trim().toLowerCase())];
  return a.length === b.length && timingSafeEqual(a, b);
}

export type LinkStatus = "live" | "paused" | "expired" | "archived";

export function linkStatus(type: LinkRow, now = new Date()): LinkStatus {
  if (type.archivedAt) return "archived";
  if (type.expiresAt && type.expiresAt <= now) return "expired";
  return type.isActive ? "live" : "paused";
}
