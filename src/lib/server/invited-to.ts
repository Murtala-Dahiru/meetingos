import { provenAddress } from "@/lib/server/address-proof";
import { prisma } from "@/lib/server/db";

/**
 * What a person was invited to or took part in, as ids, found through the
 * indexes on their address and account.
 *
 * Written as one condition ("mine, or I'm among the guests") the database has
 * to look at everybody's meetings to find somebody's: 700 ms with 80,000 of
 * them, and more with every new customer. Asked this way it takes as long as
 * the person's own list. The conditions that use the ids still say what may be
 * seen; an id alone gives no access.
 *
 * Addresses are compared exactly, in lower case. Compared through ILIKE, _ and
 * % in an address would be wildcards and match other people's invitations.
 *
 * An address nobody proved (lib/server/address-proof.ts) finds nothing.
 */

/** Newest first. More than anybody attends, and below the 32,767 values one query can carry. */
const LIMIT = 15_000;

export async function eventIdsWith(email: string): Promise<string[]> {
  const proven = await provenAddress(email);
  if (!proven) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT e."id" FROM "EventParticipant" p JOIN "CalendarEvent" e ON e."id" = p."eventId"
    WHERE p."emailAddress" = ${proven} AND e."deletedAt" IS NULL
    ORDER BY e."startUtc" DESC LIMIT ${LIMIT}`;
  return rows.map((row) => row.id);
}

/** Not the meetings a host removed them from. `declined`: also events they said no to. */
export async function meetingIdsWith(viewer: { id: string; email: string }, { declined }: { declined: boolean }): Promise<string[]> {
  // No row has an empty address, so without proof only the meetings they sat in are left.
  const email = (await provenAddress(viewer.email)) ?? "";
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    WITH found AS (
      SELECT r."meetingRecordId" AS id FROM "MeetingParticipant" p JOIN "MeetingRoom" r ON r."id" = p."meetingRoomId"
        WHERE p."userId" = ${viewer.id} AND p."joinedAt" IS NOT NULL
      UNION SELECT i."meetingRecordId" FROM "MeetingInvitation" i WHERE i."email" = ${email} AND i."status" IN ('pending', 'accepted')
      UNION SELECT m."id" FROM "EventParticipant" p JOIN "CalendarEvent" e ON e."id" = p."eventId" JOIN "MeetingRecord" m ON m."calendarEventId" = e."id"
        WHERE p."emailAddress" = ${email} AND e."deletedAt" IS NULL AND (${declined} OR p."rsvp" <> 'declined')
    )
    SELECT m."id" FROM found f JOIN "MeetingRecord" m ON m."id" = f.id
    WHERE m."origin" <> 'personal' AND NOT EXISTS (
      SELECT 1 FROM "MeetingRoom" r JOIN "MeetingParticipant" p ON p."meetingRoomId" = r."id"
      WHERE r."meetingRecordId" = m."id" AND p."userId" = ${viewer.id} AND p."removedAt" IS NOT NULL)
    ORDER BY m."createdAt" DESC LIMIT ${LIMIT}`;
  return rows.map((row) => row.id);
}
