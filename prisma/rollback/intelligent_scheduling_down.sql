-- ROLLBACK for 20261223030000_intelligent_scheduling.
-- NOT run automatically. Requires explicit approval: Zoom connections, the
-- record of guest mail, and the link settings added by it are lost. Bookings,
-- events and meetings stay. Take a backup first (node scripts/db/backup.mjs).
-- Deploy the previous code first. Afterwards delete the row from
-- _prisma_migrations. Bookings in a status the old code doesn't know are
-- turned into the nearest one it does.
BEGIN;
ALTER TABLE "Booking" DROP CONSTRAINT IF EXISTS "Booking_status_check";
ALTER TABLE "MeetingType" DROP CONSTRAINT IF EXISTS "MeetingType_visibility_check";
UPDATE "Booking" SET "status" = 'cancelled' WHERE "status" IN ('pending', 'declined', 'expired');
UPDATE "CalendarEvent" SET "status" = 'cancelled' WHERE "source" = 'booking' AND "status" = 'tentative';
UPDATE "Booking" SET "status" = 'confirmed' WHERE "status" = 'no-show';
-- The old code lists every active link, so links that weren't public or open are switched off.
UPDATE "MeetingType" SET "isActive" = false WHERE "visibility" <> 'public' OR "archivedAt" IS NOT NULL OR "expiresAt" <= now() OR "requiresApproval";
DROP TABLE IF EXISTS "BookingMessage", "EventConference", "ConferencingConnection", "RateLimitBucket";
DROP INDEX IF EXISTS "Booking_eventId_idx", "Booking_linkOwed_idx", "Booking_organizerUserId_idempotencyKey_key";
ALTER TABLE "Booking" DROP COLUMN IF EXISTS "idempotencyKey", DROP COLUMN IF EXISTS "manageSeed", DROP COLUMN IF EXISTS "linkOwed", DROP COLUMN IF EXISTS "cancelledBy", DROP COLUMN IF EXISTS "cancelReason";
ALTER TABLE "MeetingType"
  DROP COLUMN IF EXISTS "visibility", DROP COLUMN IF EXISTS "accessCodeCipher", DROP COLUMN IF EXISTS "requiresApproval",
  DROP COLUMN IF EXISTS "expiresAt", DROP COLUMN IF EXISTS "archivedAt", DROP COLUMN IF EXISTS "bufferBeforeMinutes",
  DROP COLUMN IF EXISTS "bufferAfterMinutes", DROP COLUMN IF EXISTS "minimumNoticeHours", DROP COLUMN IF EXISTS "maximumAdvanceDays",
  DROP COLUMN IF EXISTS "dailyBookingLimit", DROP COLUMN IF EXISTS "weeklyBookingLimit", DROP COLUMN IF EXISTS "guestReminders",
  DROP COLUMN IF EXISTS "followUpMessage";
COMMIT;
