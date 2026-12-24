import { createHash } from "node:crypto";
import { refreshStaleCalendars } from "@/lib/server/calendar/sync";
import { hashSessionToken } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { codeAccepted, linkInclude, takesBookings } from "./links";
import { lockOrganizer, parseSlot, reserve, type BookingOpResult } from "./service";

/**
 * Keeps a chosen time for a guest while they fill in the form.
 *
 * A hold is a courtesy and never a promise: the booking is decided under the
 * host's lock as before. A hold that has run out counts for nothing from that
 * moment, whether or not its row was removed yet. Only the guest's page knows
 * its key, a page has one hold at a time, and one visitor can keep only a few.
 */

export const HOLD_MS = 10 * 60_000;
const PER_VISITOR = 3;
const PER_HOST = 20;

const sourceHashOf = (source: string) => createHash("sha256").update(`${process.env.APP_ENCRYPTION_KEY ?? ""}:hold:${source}`).digest("hex");

export interface HoldInput {
  meetingTypeSlug: string;
  slotStartUtc: string;
  slotEndUtc: string;
  code?: string;
  holdKey: string;
  /** Where the request came from. Stored only as a hash. */
  source: string;
}

/** `heldUntil` is null when no hold was given; the guest may still book. */
export async function holdSlot(slug: string, input: HoldInput): Promise<BookingOpResult<{ heldUntil: string | null }>> {
  const missing = { ok: false as const, code: "not-found", message: "This link isn't taking bookings right now." };
  const slot = parseSlot(input.slotStartUtc, input.slotEndUtc);
  if (!slot) return { ok: false, code: "invalid", message: "That time slot is invalid." };
  const preference = await prisma.schedulingPreference.findUnique({ where: { bookingSlug: slug }, select: { user: { select: { id: true, email: true } } } });
  if (!preference) return missing;
  const host = preference.user;
  // Gives the booking that follows a calendar that is up to date.
  await refreshStaleCalendars(host.id, { maxAgeMs: 2 * 60_000, budgetMs: 2_500 });
  const [holderHash, sourceHash] = [hashSessionToken(input.holdKey), sourceHashOf(input.source)];

  return prisma.$transaction(
    async (tx): Promise<BookingOpResult<{ heldUntil: string | null }>> => {
      await lockOrganizer(tx, host.id);
      const now = new Date();
      const type = await tx.meetingType.findUnique({ where: { userId_slug: { userId: host.id, slug: input.meetingTypeSlug } }, include: linkInclude(host.id) });
      if (!type || !takesBookings(type)) return missing;
      if (!codeAccepted(type, input.code)) return { ok: false, code: "code", message: "That code isn't right. Ask your host for it." };
      const reserved = await reserve(tx, host, type, slot, { holdKey: input.holdKey });
      if (!reserved.ok) return reserved;

      const active = await tx.slotHold.findMany({ where: { organizerUserId: host.id, expiresAt: { gt: now } }, select: { holderHash: true, sourceHash: true, meetingTypeId: true, startUtc: true, expiresAt: true } });
      const own = active.find((hold) => hold.holderHash === holderHash);
      // Asking again for the same time doesn't make it last longer.
      if (own && own.meetingTypeId === type.id && own.startUtc.getTime() === slot.startUtc.getTime()) return { ok: true, data: { heldUntil: own.expiresAt.toISOString() } };
      const others = active.filter((hold) => hold !== own);
      if (others.length >= PER_HOST || others.filter((hold) => hold.sourceHash === sourceHash).length >= PER_VISITOR) return { ok: true, data: { heldUntil: null } };
      const data = { organizerUserId: host.id, meetingTypeId: type.id, sourceHash, ...slot, expiresAt: new Date(now.getTime() + HOLD_MS) };
      await tx.slotHold.upsert({ where: { holderHash }, create: { ...data, holderHash }, update: data });
      return { ok: true, data: { heldUntil: data.expiresAt.toISOString() } };
    },
    { timeout: 20_000, maxWait: 15_000 },
  );
}

/** The guest went back or left the page. */
export async function releaseHold(holdKey: string): Promise<void> {
  await prisma.slotHold.deleteMany({ where: { holderHash: hashSessionToken(holdKey) } });
}

export async function clearExpiredHolds(): Promise<void> {
  await prisma.slotHold.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}
