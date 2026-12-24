-- Undoes 20261224210000_settings. Lost: preferences saved to accounts (browsers
-- keep their own copy), organization profiles, logos and rules. Members who are
-- suspended stay out and have to be invited again. Logo files stay in the
-- storage bucket under organizations/. Back up before running.
BEGIN;
DROP TRIGGER IF EXISTS suspended_member_guard ON "Membership";
DROP FUNCTION IF EXISTS suspended_member_guard();
DROP TABLE IF EXISTS "SuspendedMember", "OrganizationPolicy", "OrganizationProfile", "AccountPreference";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261224210000_settings';
COMMIT;
