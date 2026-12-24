-- Undoes 20261224200000_guest_meetings. Every /meet link stops working for good, so go back to the older app version first.
BEGIN;
DROP TABLE IF EXISTS "MeetingGuestGrant";
DROP TABLE IF EXISTS "MeetingLink";
DROP TABLE IF EXISTS "MeetingGuestAccess";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261224200000_guest_meetings';
COMMIT;
