import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { normalizeEmail, normalizePhone } from "./model";

/**
 * Which identity belongs to whom. An address has exactly one owner per user:
 * the contact it is the main address of, or the one that lists it. A merged
 * contact stands for the person it was merged into.
 */

type Tx = Prisma.TransactionClient | PrismaClient;

export interface IdentityOwner {
  id: string;
  name: string;
  archived: boolean;
}

/** Owners of these addresses. Addresses nobody owns are left out. */
export async function ownersOfEmails(userId: string, emails: string[], tx: Tx = prisma): Promise<Map<string, IdentityOwner>> {
  const wanted = [...new Set(emails.map(normalizeEmail))];
  if (wanted.length === 0) return new Map();
  const person = { select: { id: true, name: true, archivedAt: true, mergedInto: { select: { id: true, name: true, archivedAt: true } } } } as const;
  const [identities, contacts] = await Promise.all([
    tx.contactIdentity.findMany({ where: { userId, kind: "email", value: { in: wanted } }, select: { value: true, contact: person } }),
    tx.contact.findMany({ where: { userId, emailAddress: { in: wanted } }, select: { emailAddress: true, ...person.select } }),
  ]);
  const owner = (row: (typeof identities)[number]["contact"]): IdentityOwner => {
    const target = row.mergedInto ?? row;
    return { id: target.id, name: target.name, archived: target.archivedAt !== null };
  };
  // A main address wins over a listed one, should the two ever disagree.
  return new Map([
    ...identities.map((row) => [row.value, owner(row.contact)] as const),
    ...contacts.map((row) => [normalizeEmail(row.emailAddress), owner(row)] as const),
  ]);
}

export async function ownerOfPhone(userId: string, phone: string): Promise<IdentityOwner | null> {
  const value = normalizePhone(phone);
  if (!value) return null;
  const row = await prisma.contactIdentity.findUnique({
    where: { userId_kind_value: { userId, kind: "phone", value } },
    select: { contact: { select: { id: true, name: true, archivedAt: true } } },
  });
  return row ? { id: row.contact.id, name: row.contact.name, archived: row.contact.archivedAt !== null } : null;
}

const SYNC_EVERY_MS = 60_000;
const lastSync = new Map<string, number>();

/** True once a minute per user, so page loads don't repeat the work. */
export function claimIdentitySync(userId: string, now = Date.now()): boolean {
  if (now - (lastSync.get(userId) ?? 0) < SYNC_EVERY_MS) return false;
  lastSync.set(userId, now);
  return true;
}

/**
 * Lists every main address as an identity and records when each address was
 * last seen in mail or in a meeting that took place. Four set-based
 * statements whatever the size; no address ever changes owner here.
 */
export async function syncContactIdentities(userId: string): Promise<void> {
  await prisma.$executeRaw`
    INSERT INTO "ContactIdentity" ("id", "userId", "contactId", "kind", "value", "label", "source", "sourceRef", "isPrimary", "createdAt")
    SELECT gen_random_uuid()::text, c."userId", c."id", 'email', lower(c."emailAddress"), 'work', c."source", '', true, now()
    FROM "Contact" c WHERE c."userId" = ${userId} AND c."mergedIntoId" IS NULL
    ON CONFLICT ("userId", "kind", "value") DO NOTHING`;
  await prisma.$executeRaw`
    UPDATE "ContactIdentity" i SET "lastSeenAt" = seen.at
    FROM (
      SELECT value, max(at) AS at FROM (
        SELECT lower(p."emailAddress") AS value, m."sentAt" AS at
        FROM "MessageParticipant" p JOIN "Message" m ON m."id" = p."messageId" JOIN "Conversation" c ON c."id" = m."conversationId"
        WHERE c."userId" = ${userId}
        UNION ALL
        SELECT lower(p."emailAddress"), e."startUtc"
        FROM "EventParticipant" p JOIN "CalendarEvent" e ON e."id" = p."eventId"
        WHERE e."ownerUserId" = ${userId} AND e."deletedAt" IS NULL AND e."status" = 'confirmed' AND e."endUtc" <= (now() AT TIME ZONE 'UTC')
      ) every_sighting GROUP BY value
    ) seen
    WHERE i."userId" = ${userId} AND i."kind" = 'email' AND i."value" = seen.value AND (i."lastSeenAt" IS NULL OR i."lastSeenAt" < seen.at)`;
  await prisma.$executeRaw`
    UPDATE "Contact" c SET "lastInteractionAt" = seen.at
    FROM (SELECT "contactId", max("lastSeenAt") AS at FROM "ContactIdentity" WHERE "userId" = ${userId} AND "lastSeenAt" IS NOT NULL GROUP BY "contactId") seen
    WHERE c."id" = seen."contactId" AND c."mergedIntoId" IS NULL AND (c."lastInteractionAt" IS NULL OR c."lastInteractionAt" < seen.at)`;
}
