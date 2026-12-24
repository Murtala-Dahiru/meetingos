-- ROLLBACK for 20261224200000_public_booking.
-- NOT run automatically. Requires explicit approval: organization booking rules
-- and the link settings added by it are lost. Bookings, events and meetings stay.
-- Take a backup first (node scripts/db/backup.mjs) and deploy the previous code
-- first. Afterwards delete the row from _prisma_migrations.
BEGIN;
-- The old code doesn't know these limits, so links that relied on them are switched off.
UPDATE "MeetingType" SET "isActive" = false WHERE "organizationId" IS NOT NULL OR NOT "guestCanReschedule" OR NOT "guestCanCancel";
DROP TABLE IF EXISTS "SlotHold", "BookingPolicy";
ALTER TABLE "MeetingType"
  DROP COLUMN IF EXISTS "waitingRoom", DROP COLUMN IF EXISTS "guestCanReschedule",
  DROP COLUMN IF EXISTS "guestCanCancel", DROP COLUMN IF EXISTS "organizationId";
ALTER TABLE "SchedulingPreference" DROP COLUMN IF EXISTS "bookingUsePhoto", DROP COLUMN IF EXISTS "bookingEmails";
COMMIT;
