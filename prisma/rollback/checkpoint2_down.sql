-- ROLLBACK for checkpoint 2 (20261222010000_org_tenancy, 20261222010100_tenant_guards_rls).
-- NOT run automatically. Requires explicit approval: it drops the invitation
-- table (pending invitations are lost) and the tenancy columns.
-- Take a backup first (node scripts/db/backup.mjs). Afterwards delete the two
-- rows from _prisma_migrations and revert the schema/code commit.
BEGIN;
DROP POLICY IF EXISTS calendar_event_owner_select ON public."CalendarEvent";
DROP POLICY IF EXISTS meeting_tenant_select ON public."MeetingRecord";
DROP POLICY IF EXISTS invitation_admin_select ON public."OrganizationInvitation";
DROP POLICY IF EXISTS membership_same_org_select ON public."Membership";
DROP POLICY IF EXISTS org_member_select ON public."Organization";
REVOKE ALL ON public."CalendarEvent", public."MeetingRecord", public."Membership", public."Organization" FROM authenticated;
DROP TRIGGER IF EXISTS personal_org_single_member ON public."Membership";
DROP TRIGGER IF EXISTS booking_tenant_guard ON public."Booking";
DROP TRIGGER IF EXISTS calendar_event_tenant_guard ON public."CalendarEvent";
DROP TRIGGER IF EXISTS meeting_record_tenant_guard ON public."MeetingRecord";
DROP SCHEMA IF EXISTS app CASCADE;
CREATE OR REPLACE FUNCTION public.handle_auth_user_deleted()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN DELETE FROM public."User" WHERE id = OLD.id::text; RETURN OLD; END; $$;
ALTER TABLE public."MeetingRecord" DROP CONSTRAINT IF EXISTS "MeetingRecord_organizationId_fkey";
ALTER TABLE public."Booking" DROP CONSTRAINT IF EXISTS "Booking_orgId_fkey";
ALTER TABLE public."CalendarEvent" DROP CONSTRAINT IF EXISTS "CalendarEvent_orgId_fkey";
ALTER TABLE public."AuditEvent" DROP CONSTRAINT IF EXISTS "AuditEvent_organizationId_fkey";
ALTER TABLE public."Membership" DROP CONSTRAINT IF EXISTS "Membership_role_check";
DROP TABLE IF EXISTS public."OrganizationInvitation";
DROP INDEX IF EXISTS public."CalendarEvent_orgId_idx";
DROP INDEX IF EXISTS public."Booking_orgId_idx";
ALTER TABLE public."MeetingRecord" DROP COLUMN IF EXISTS "organizationId";
ALTER TABLE public."AuditEvent" DROP COLUMN IF EXISTS "organizationId";
ALTER TABLE public."Organization" DROP COLUMN IF EXISTS "personal", DROP COLUMN IF EXISTS "createdById";
COMMIT;
