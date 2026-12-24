-- Undoes 20261222160000_people_relationships. Run intelligent_scheduling_down.sql first.
-- Loses anything stored in the new columns and tables: back up before running.
-- Notes copied from "Contact"."notes" stay as ordinary private notes (the
-- original column was never changed), and quieted reminders stay quiet.
BEGIN;
DROP TABLE IF EXISTS "ContactDuplicateDismissal";
DROP TABLE IF EXISTS "ContactOrganizationTag";
DROP INDEX IF EXISTS "Contact_userId_lastInteractionAt_idx";
DROP INDEX IF EXISTS "Contact_userId_createdAt_idx";
ALTER TABLE "ContactNote" DROP COLUMN IF EXISTS "organizationId", DROP COLUMN IF EXISTS "format";
ALTER TABLE "ContactNoteVersion" DROP COLUMN IF EXISTS "format";
ALTER TABLE "ContactOrganization" DROP COLUMN IF EXISTS "archivedAt";
ALTER TABLE "SchedulingPreference" DROP COLUMN IF EXISTS "followUpReminders";
ALTER TABLE "Contact" DROP COLUMN IF EXISTS "fieldSourcesJson";
ALTER TABLE "FollowUp" DROP COLUMN IF EXISTS "reminderAt", DROP COLUMN IF EXISTS "direction";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261222160000_people_relationships';
COMMIT;
