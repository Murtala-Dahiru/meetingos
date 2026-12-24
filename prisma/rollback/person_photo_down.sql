-- Undoes 20261224090000_person_photo. Everybody goes back to initials.
-- The pictures themselves stay in the storage bucket under people/ and have to be removed there.
BEGIN;
DROP TABLE IF EXISTS "PersonPhoto";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261224090000_person_photo';
COMMIT;
