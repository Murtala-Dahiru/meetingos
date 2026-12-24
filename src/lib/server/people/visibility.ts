import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { mayRead, type Audience, type Relation } from "@/lib/people/identity";

/**
 * How a viewer knows a registered person. This is the one rule behind the
 * profile card, search, links between contacts and accounts, and sharing.
 *
 * Putting somebody into one's address book is not a way to know them: it
 * gives no right to anything. Being connected needs both sides.
 */

/** Every way, as columns, for the account in alias "u". */
const waysSql = (viewerId: string) => Prisma.sql`
  EXISTS (
    SELECT 1 FROM "Membership" va JOIN "Membership" vb ON vb."organizationId" = va."organizationId"
    WHERE va."userId" = ${viewerId} AND vb."userId" = u."id"
  ) AS "colleague",
  EXISTS (
    SELECT 1 FROM "ContactInvitation" vi WHERE vi."confirmedAt" IS NOT NULL AND vi."endedAt" IS NULL
      AND ((vi."inviterId" = ${viewerId} AND vi."acceptedById" = u."id") OR (vi."inviterId" = u."id" AND vi."acceptedById" = ${viewerId}))
  ) AS "connection",
  EXISTS (
    SELECT 1 FROM "ChatGuest" vg JOIN "Membership" vm ON vm."organizationId" = vg."organizationId" AND vm."userId" = ${viewerId}
    WHERE vg."userId" = u."id" AND vg."revokedAt" IS NULL
  ) AS "ourGuest",
  EXISTS (
    SELECT 1 FROM "ChatMember" ca JOIN "ChatMember" cb ON cb."conversationId" = ca."conversationId"
    WHERE ca."userId" = ${viewerId} AND cb."userId" = u."id"
  ) AS "conversation",
  EXISTS (
    SELECT 1 FROM "MeetingParticipant" pa JOIN "MeetingParticipant" pb ON pb."meetingRoomId" = pa."meetingRoomId"
    WHERE pa."userId" = ${viewerId} AND pb."userId" = u."id" AND pa."joinedAt" IS NOT NULL AND pb."joinedAt" IS NOT NULL
  ) AS "met"`;

interface Ways {
  id: string;
  colleague: boolean;
  connection: boolean;
  ourGuest: boolean;
  conversation: boolean;
  met: boolean;
}

export interface Known {
  relation: Relation;
  /** A guest of one of the viewer's organizations, which invited them by address. */
  ourGuest: boolean;
}

/** The accounts among these the viewer knows. The others are left out, as if they didn't exist. */
export async function knownAccounts(viewerId: string, userIds: string[]): Promise<Map<string, Known>> {
  const wanted = [...new Set(userIds)];
  if (wanted.length === 0) return new Map();
  const rows = await prisma.$queryRaw<Ways[]>`SELECT u."id", ${waysSql(viewerId)} FROM "User" u WHERE u."id" IN (${Prisma.join(wanted)})`;
  return new Map(
    rows.flatMap((row): [string, Known][] => {
      const relation: Relation | null =
        row.id === viewerId ? "self" : row.colleague ? "colleague" : row.connection ? "connection" : row.conversation || row.ourGuest ? "conversation" : row.met ? "met" : null;
      return relation ? [[row.id, { relation, ourGuest: row.ourGuest }]] : [];
    }),
  );
}

/** Whose presence and picture a viewer sees, and who turns up in search by name: the closer ways only. */
export const closeTo = (viewerId: string): Prisma.UserWhereInput => ({
  OR: [
    { id: viewerId },
    { memberships: { some: { organization: { memberships: { some: { userId: viewerId } } } } } },
    { chatMemberships: { some: { conversation: { members: { some: { userId: viewerId } } } } } },
    { chatGuestAccess: { some: { revokedAt: null, organization: { memberships: { some: { userId: viewerId } } } } } },
    { contactInvitationsSent: { some: { acceptedById: viewerId, confirmedAt: { not: null }, endedAt: null } } },
    { contactInvitationsAccepted: { some: { inviterId: viewerId, confirmedAt: { not: null }, endedAt: null } } },
  ],
});

/** The viewer may know the address this account signs in with. */
export const emailReadable = (known: Known, emailAudience: string | undefined): boolean =>
  known.ourGuest || mayRead((emailAudience ?? "organization") as Audience, known.relation);

/**
 * Accounts that proved they own one of these addresses, as far as the viewer
 * may know: the address is open to them, or its owner agreed to be found by
 * it. Whether any other address has an account is never told.
 */
export async function accountsByEmail(viewerId: string, emails: string[]): Promise<Map<string, { userId: string } & Known>> {
  const wanted = [...new Set(emails.map((email) => email.trim().toLowerCase()).filter(Boolean))];
  if (wanted.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ email: string; id: string; discoverable: boolean | null; audience: string | null }[]>`
    SELECT lower(u."email") AS "email", u."id", p."discoverable", p."emailAudience" AS "audience"
    FROM "User" u LEFT JOIN "PersonProfile" p ON p."userId" = u."id"
    WHERE lower(u."email") IN (${Prisma.join(wanted)}) AND u."emailVerifiedAt" IS NOT NULL
    UNION ALL
    SELECT i."value", i."userId", p."discoverable", p."emailAudience"
    FROM "PersonIdentity" i LEFT JOIN "PersonProfile" p ON p."userId" = i."userId"
    WHERE i."value" IN (${Prisma.join(wanted)}) AND i."matchable"`;
  const known = await knownAccounts(viewerId, rows.map((row) => row.id));
  const found = new Map<string, { userId: string } & Known>();
  for (const row of rows) {
    // The address an account signs in with comes first in the rows and wins.
    if (found.has(row.email)) continue;
    const how = known.get(row.id);
    if (how && (row.discoverable || emailReadable(how, row.audience ?? undefined))) found.set(row.email, { userId: row.id, ...how });
    else if (!how && row.discoverable) found.set(row.email, { userId: row.id, relation: "found", ourGuest: false });
  }
  return found;
}
