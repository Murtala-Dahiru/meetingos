import { prisma } from "@/lib/server/db";
import { normalizeEmail, type IdentitySource } from "./model";

/**
 * Contact identity synchronization (Phase 8, Part 7).
 *
 * MeetingOS already creates canonical Contact rows from observed identities
 * (inbox sightings, calendar attendees). This layer adds the identity ledger:
 * every email/phone a person was seen with becomes a ContactIdentity row,
 * source-labeled, so profiles can answer "which identities belong to this
 * person" and duplicate detection has exact data to work with.
 *
 * Exact-match only — no name-based inference anywhere in this file.
 */

interface IdentitySighting {
  email: string;
  name: string;
  sentAt: Date;
  source: IdentitySource;
  sourceRef?: string;
}

/** In-memory per-user throttle so routine page loads don't re-scan constantly. */
const SYNC_THROTTLE_MS = 60_000;
const lastSyncByUser = new Map<string, number>();

export function identitySyncDue(userId: string): boolean {
  const last = lastSyncByUser.get(userId) ?? 0;
  return Date.now() - last >= SYNC_THROTTLE_MS;
}

/**
 * Scans authorized identity sources and reconciles the identity ledger.
 * Safe to call from any People page/API load (throttled by identitySyncDue).
 * Sources: inbox message participants, own calendar event participants,
 * meeting invitations on own meeting records.
 */
export async function syncContactIdentities(userId: string, ownerEmail: string): Promise<{ identities: number }> {
  const owner = normalizeEmail(ownerEmail);
  const sightings: IdentitySighting[] = [];

  // 1. Inbox — message participants on the user's conversations.
  const inboxParticipants = await prisma.messageParticipant.findMany({
    where: { message: { conversation: { userId } } },
    select: {
      role: true,
      name: true,
      emailAddress: true,
      message: { select: { sentAt: true } },
    },
    orderBy: { message: { sentAt: "desc" } },
    take: 2500,
  });
  for (const p of inboxParticipants) {
    const email = normalizeEmail(p.emailAddress);
    if (!email.includes("@") || email === owner) continue;
    sightings.push({ email, name: p.name, sentAt: p.message.sentAt, source: "inbox" });
  }

  // 2. Calendar — participants on the user's own (non-deleted) events.
  const eventParticipants = await prisma.eventParticipant.findMany({
    where: { event: { ownerUserId: userId, deletedAt: null } },
    select: { name: true, emailAddress: true, event: { select: { startUtc: true, title: true } } },
    take: 2500,
  });
  for (const p of eventParticipants) {
    const email = normalizeEmail(p.emailAddress);
    if (!email.includes("@") || email === owner) continue;
    sightings.push({ email, name: p.name, sentAt: p.event.startUtc, source: "calendar", sourceRef: p.event.title });
  }

  // 3. Meetings — invitations on the user's own meeting records.
  const invitations = await prisma.meetingInvitation.findMany({
    where: { meetingRecord: { userId } },
    select: { email: true, invitedAt: true, meetingRecord: { select: { title: true } } },
    take: 1500,
  });
  for (const inv of invitations) {
    const email = normalizeEmail(inv.email);
    if (!email.includes("@") || email === owner) continue;
    sightings.push({ email, name: "", sentAt: inv.invitedAt, source: "meetings", sourceRef: inv.meetingRecord.title });
  }

  // Latest sighting per email wins for name/lastSeen.
  const byEmail = new Map<string, IdentitySighting>();
  for (const s of sightings) {
    const existing = byEmail.get(s.email);
    if (!existing || s.sentAt > existing.sentAt) byEmail.set(s.email, s);
  }

  let identities = 0;
  for (const [email, sighting] of byEmail) {
    const contact = await prisma.contact.findUnique({
      where: { userId_emailAddress: { userId, emailAddress: email } },
      select: { id: true },
    });
    if (!contact) continue; // canonical contact creation stays with the existing resolvers
    const result = await prisma.contactIdentity.upsert({
      where: { userId_kind_value: { userId, kind: "email", value: email } },
      create: {
        userId,
        contactId: contact.id,
        kind: "email",
        value: email,
        label: "work",
        source: sighting.source,
        sourceRef: sighting.sourceRef ?? "",
        lastSeenAt: sighting.sentAt,
      },
      update: {
        lastSeenAt: sighting.sentAt,
        source: sighting.source,
      },
    });
    if (result) identities += 1;
  }

  // Mirror the primary email as an identity row too (isPrimary marker) so the
  // ledger is complete without a special case in every reader.
  const contacts = await prisma.contact.findMany({
    where: { userId, archivedAt: null, mergedIntoId: null },
    select: { id: true, emailAddress: true },
  });
  for (const contact of contacts) {
    const primary = normalizeEmail(contact.emailAddress);
    await prisma.contactIdentity.upsert({
      where: { userId_kind_value: { userId, kind: "email", value: primary } },
      create: {
        userId,
        contactId: contact.id,
        kind: "email",
        value: primary,
        label: "work",
        source: "manual",
        isPrimary: true,
      },
      update: { isPrimary: true, contactId: contact.id },
    });
  }

  lastSyncByUser.set(userId, Date.now());
  return { identities };
}

/**
 * All email identities of one contact (primary first). Used by timeline,
 * commitments, briefings and conversation linking — every reader matches the
 * FULL identity set, never just Contact.emailAddress.
 */
export async function contactEmailSet(userId: string, contactId: string): Promise<string[]> {
  const rows = await prisma.contactIdentity.findMany({
    where: { userId, contactId, kind: "email" },
    select: { value: true, isPrimary: true },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });
  if (rows.length) return rows.map((r) => r.value);
  const contact = await prisma.contact.findUnique({
    where: { id: contactId },
    select: { emailAddress: true },
  });
  return contact ? [normalizeEmail(contact.emailAddress)] : [];
}
