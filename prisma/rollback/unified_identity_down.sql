-- Undoes 20261224150000_unified_identity. Contacts, memberships and everything
-- older stay. Lost: profile texts and usernames, links to accounts, shares,
-- connections and their invitations, connected address books, teams, and the
-- two new columns. Back up before running.
BEGIN;
DROP TRIGGER IF EXISTS people_membership_ended ON "Membership";
DROP TRIGGER IF EXISTS person_identity_ended ON "ConnectedAccount";
DROP TABLE IF EXISTS "OrganizationTeamMember", "OrganizationTeam", "ContactConnection", "ContactInvitation", "ContactShare", "ContactLink", "PersonIdentity", "PersonProfile";
DROP FUNCTION IF EXISTS contact_link_guard(), contact_share_guard(), team_member_guard(), people_membership_ended(), person_identity_ended();
DROP INDEX IF EXISTS "Contact_name_trgm_idx", "Contact_emailAddress_trgm_idx", "Contact_organization_trgm_idx";
ALTER TABLE "Contact" DROP COLUMN IF EXISTS "website";
ALTER TABLE "Membership" DROP COLUMN IF EXISTS "title";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261224150000_unified_identity';
COMMIT;
