import { createHmac } from "node:crypto";
import { hashSessionToken } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { appUrl } from "@/lib/server/calendar/context";
import { occurrenceOf } from "@/lib/server/meetings/lifecycle";

/**
 * Meeting links and what they allow.
 *
 *   link    a secret address, /meet/<token>. One is for everybody, others are
 *           made for one invited address. Resetting makes a new secret.
 *   grant   what opening a link gave one browser or account: this meeting,
 *           for a day, until it is taken back.
 *
 * The token is derived from the link's row with the server's key, so the
 * organizer can copy it again although the database holds only its hash.
 * A link gets people to the door; evaluateJoin decides whether it opens.
 */

const GRANT_MS = 24 * 60 * 60_000;
/** After a one-off meeting is over, its link is good for this long. */
const LINK_GRACE_MS = 24 * 60 * 60_000;

function tokenOf(linkId: string): string {
  const key = process.env.APP_ENCRYPTION_KEY;
  if (!key) throw new Error("APP_ENCRYPTION_KEY is not configured on the server");
  return createHmac("sha256", key).update(`meeting-link:${linkId}`).digest("base64url").slice(0, 32);
}
export const isLinkToken = (token: unknown): token is string => typeof token === "string" && /^[A-Za-z0-9_-]{32}$/.test(token);
export const meetPath = (token: string) => `/meet/${token}`;

export interface LinkRow {
  id: string;
  meetingRecordId: string;
  email: string | null;
  revokedAt: Date | null;
}

/** The token of the meeting's link, made when it is first needed. With an address: the link for that person. */
export async function linkTokenFor(meetingRecordId: string, email: string | null = null, createdByUserId: string | null = null): Promise<string> {
  const where = { meetingRecordId, email: email?.trim().toLowerCase() ?? null, revokedAt: null };
  const known = await prisma.meetingLink.findFirst({ where, orderBy: { createdAt: "asc" }, select: { id: true } });
  if (known) return tokenOf(known.id);
  return prisma.$transaction(async (tx) => {
    // Two people copying at once get the same link.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"meeting-link:" + meetingRecordId}))`;
    const raced = await tx.meetingLink.findFirst({ where, orderBy: { createdAt: "asc" }, select: { id: true } });
    if (raced) return tokenOf(raced.id);
    const id = crypto.randomUUID();
    const token = tokenOf(id);
    await tx.meetingLink.create({ data: { ...where, id, tokenHash: hashSessionToken(token), createdByUserId } });
    return token;
  }, { timeout: 20_000, maxWait: 10_000 });
}

/** The whole address, for mail and calendar files. Null when this app's own address isn't configured. */
export async function meetUrl(meetingRecordId: string, email: string | null = null): Promise<string | null> {
  if (!appUrl("/")) return null;
  return appUrl(meetPath(await linkTokenFor(meetingRecordId, email)));
}

/** The link behind a token, also one that was taken back. */
export async function findLink(token: unknown): Promise<LinkRow | null> {
  if (!isLinkToken(token)) return null;
  return prisma.meetingLink.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    select: { id: true, meetingRecordId: true, email: true, revokedAt: true },
  });
}

/** Whether the meeting this link was for lies so far back that the link has expired. */
export async function linkExpired(record: { id: string; origin: string; status: string; scheduledStartUtc: Date | null; occurrenceIndex: number | null; calendarEventId: string | null; room: { status: string } | null }, now = new Date()): Promise<boolean> {
  if (record.origin === "personal" || record.room?.status === "active") return false;
  const event = record.calendarEventId
    ? await prisma.calendarEvent.findUnique({ where: { id: record.calendarEventId }, include: { exceptions: true } })
    : null;
  if (event?.recurrenceFreq && occurrenceOf(record, event, event.exceptions, now)) return false;
  const end = event?.endUtc ?? record.scheduledStartUtc;
  return end !== null && end.getTime() + LINK_GRACE_MS < now.getTime();
}

type Who = { userId: string | null; guestKey: string | null };
const mine = (meetingRecordId: string, who: Who) =>
  who.userId
    ? { meetingRecordId_userId: { meetingRecordId, userId: who.userId } }
    : { meetingRecordId_guestKey: { meetingRecordId, guestKey: who.guestKey ?? "-" } };

/** Notes that this person came by this link. Renews a grant they already had. */
export async function giveGrant(meetingRecordId: string, who: Who, linkId: string | null, now = new Date()): Promise<void> {
  if (!who.userId && !who.guestKey) return;
  const data = { linkId, expiresAt: new Date(now.getTime() + GRANT_MS), revokedAt: null };
  await prisma.meetingGuestGrant.upsert({
    where: mine(meetingRecordId, who),
    create: { meetingRecordId, userId: who.userId, guestKey: who.userId ? null : who.guestKey, ...data },
    update: data,
  });
}

export interface Entry {
  /** They came by a link, or an old one with the record's id, and it wasn't taken from them. */
  open: boolean;
  /** The link was reset since. Good for staying and for coming straight back, not for coming in. */
  stale: boolean;
  /** Their link was made for one invited address. */
  personal: boolean;
}

/** What this person's link allows right now. Asked on every request of a guest. */
export async function entryOf(meetingRecordId: string, who: Who, now = new Date()): Promise<Entry> {
  if (!who.userId && !who.guestKey) return { open: false, stale: false, personal: false };
  const [grant, access] = await Promise.all([
    prisma.meetingGuestGrant.findUnique({ where: mine(meetingRecordId, who), select: { revokedAt: true, expiresAt: true, linkId: true, link: { select: { email: true, revokedAt: true } } } }),
    prisma.meetingGuestAccess.findUnique({ where: { meetingRecordId }, select: { idLinkOpen: true } }),
  ]);
  if (!grant) return { open: access?.idLinkOpen ?? false, stale: false, personal: false };
  const open = grant.revokedAt === null && grant.expiresAt > now;
  const stale = grant.link ? grant.link.revokedAt !== null : !access?.idLinkOpen;
  return { open, stale, personal: open && Boolean(grant.link?.email) };
}

/**
 * Takes links back. Whoever came by one of them and isn't in the room right
 * now loses their access; people in the meeting stay until they are removed.
 */
async function takeBack(meetingRecordId: string, which: { email: string | null }, now: Date): Promise<void> {
  const links = await prisma.meetingLink.findMany({ where: { meetingRecordId, ...which, revokedAt: null }, select: { id: true } });
  const ids = links.map((link) => link.id);
  const from = which.email === null ? { OR: [{ linkId: { in: ids } }, { linkId: null }] } : { linkId: { in: ids } };
  const room = await prisma.meetingRoom.findUnique({ where: { meetingRecordId }, select: { id: true, status: true } });
  await prisma.meetingLink.updateMany({ where: { id: { in: ids } }, data: { revokedAt: now } });
  if (which.email === null) {
    await prisma.meetingGuestAccess.upsert({ where: { meetingRecordId }, create: { meetingRecordId }, update: { idLinkOpen: false } });
  }
  // Read after the links are closed, so nobody slips in between.
  const seated = room?.status === "active"
    ? await prisma.meetingParticipant.findMany({ where: { meetingRoomId: room.id, joinedAt: { not: null }, leftAt: null, removedAt: null }, select: { guestKey: true, userId: true } })
    : [];
  const holders = await prisma.meetingGuestGrant.findMany({ where: { meetingRecordId, revokedAt: null, ...from }, select: { id: true, guestKey: true, userId: true } });
  const here = (person: Who) => seated.some((seat) => (person.userId ? seat.userId === person.userId : seat.guestKey === person.guestKey));
  const out = holders.filter((holder) => !here(holder));
  await prisma.meetingGuestGrant.updateMany({ where: { id: { in: out.map((holder) => holder.id) } }, data: { revokedAt: now } });
  if (room && out.length > 0) {
    await prisma.meetingAdmission.deleteMany({
      where: {
        meetingRoomId: room.id,
        state: { in: ["waiting", "admitted"] },
        OR: [{ guestKey: { in: out.flatMap((holder) => holder.guestKey ?? []) } }, { userId: { in: out.flatMap((holder) => holder.userId ?? []) } }],
      },
    });
  }
}

/** The old link stops working, a new one takes its place. Links made for one person stay. */
export async function resetLink(meetingRecordId: string, byUserId: string, now = new Date()): Promise<string> {
  await takeBack(meetingRecordId, { email: null }, now);
  return linkTokenFor(meetingRecordId, null, byUserId);
}

export const revokePersonalLink = (meetingRecordId: string, email: string, now = new Date()) => takeBack(meetingRecordId, { email: email.trim().toLowerCase() }, now);
