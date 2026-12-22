-- Checkpoint 2: database-enforced tenant isolation.
--   A. helper functions (schema `app`, not exposed by the Data API)
--   B. tenant guard triggers: cross-tenant writes are impossible even if a
--      server code path is wrong
--   C. RLS policies + narrow SELECT grants for direct (Data API) reads
--   D. account-deletion lifecycle: remove the user's personal workspaces

-- A. Helpers -----------------------------------------------------------------
CREATE SCHEMA IF NOT EXISTS app;
REVOKE ALL ON SCHEMA app FROM PUBLIC;

CREATE OR REPLACE FUNCTION app.is_org_member(org text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Membership" m
    WHERE m."organizationId" = org AND m."userId" = (SELECT auth.uid())::text
  );
$$;

CREATE OR REPLACE FUNCTION app.has_org_role(org text, roles text[])
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."Membership" m
    WHERE m."organizationId" = org AND m."userId" = (SELECT auth.uid())::text AND m.role = ANY (roles)
  );
$$;

CREATE OR REPLACE FUNCTION app.is_meeting_participant(meeting_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public."MeetingRoom" r
    JOIN public."MeetingParticipant" p ON p."meetingRoomId" = r.id
    WHERE r."meetingRecordId" = meeting_id
      AND p."userId" = (SELECT auth.uid())::text
      AND p."removedAt" IS NULL
  );
$$;

-- Used by triggers (runs as owner; not callable by API roles).
CREATE OR REPLACE FUNCTION app.assert_org_member(member_id text, org text, what text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF member_id IS NULL OR org IS NULL OR NOT EXISTS (
    SELECT 1 FROM public."Membership" m WHERE m."organizationId" = org AND m."userId" = member_id
  ) THEN
    RAISE EXCEPTION 'tenant_violation: % is not a member of the record''s organization', what
      USING ERRCODE = '42501';
  END IF;
END;
$$;

-- B. Tenant guards -------------------------------------------------------------
CREATE OR REPLACE FUNCTION app.meeting_record_tenant_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app.assert_org_member(NEW."userId", NEW."organizationId", 'meeting organizer');
  IF NEW."calendarEventId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public."CalendarEvent" e
    WHERE e.id = NEW."calendarEventId" AND e."orgId" = NEW."organizationId"
  ) THEN
    RAISE EXCEPTION 'tenant_violation: meeting and calendar event belong to different organizations'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER meeting_record_tenant_guard
  BEFORE INSERT OR UPDATE OF "organizationId", "userId", "calendarEventId" ON public."MeetingRecord"
  FOR EACH ROW EXECUTE FUNCTION app.meeting_record_tenant_guard();

CREATE OR REPLACE FUNCTION app.calendar_event_tenant_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app.assert_org_member(NEW."ownerUserId", NEW."orgId", 'event owner');
  RETURN NEW;
END;
$$;

CREATE TRIGGER calendar_event_tenant_guard
  BEFORE INSERT OR UPDATE OF "orgId", "ownerUserId" ON public."CalendarEvent"
  FOR EACH ROW EXECUTE FUNCTION app.calendar_event_tenant_guard();

CREATE OR REPLACE FUNCTION app.booking_tenant_guard()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM app.assert_org_member(NEW."organizerUserId", NEW."orgId", 'booking organizer');
  IF NOT EXISTS (
    SELECT 1 FROM public."CalendarEvent" e WHERE e.id = NEW."eventId" AND e."orgId" = NEW."orgId"
  ) THEN
    RAISE EXCEPTION 'tenant_violation: booking and event belong to different organizations'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER booking_tenant_guard
  BEFORE INSERT OR UPDATE OF "orgId", "organizerUserId", "eventId" ON public."Booking"
  FOR EACH ROW EXECUTE FUNCTION app.booking_tenant_guard();

-- Personal workspaces have exactly one member.
CREATE OR REPLACE FUNCTION app.personal_org_single_member()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public."Organization" o WHERE o.id = NEW."organizationId" AND o.personal)
     AND EXISTS (SELECT 1 FROM public."Membership" m
                 WHERE m."organizationId" = NEW."organizationId" AND m."userId" <> NEW."userId") THEN
    RAISE EXCEPTION 'tenant_violation: a personal workspace cannot have other members'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER personal_org_single_member
  BEFORE INSERT OR UPDATE OF "organizationId", "userId" ON public."Membership"
  FOR EACH ROW EXECUTE FUNCTION app.personal_org_single_member();

-- Only the read helpers are callable by signed-in API users (needed by policies).
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC, anon, authenticated;
GRANT USAGE ON SCHEMA app TO authenticated;
GRANT EXECUTE ON FUNCTION app.is_org_member(text), app.has_org_role(text, text[]),
  app.is_meeting_participant(text) TO authenticated;

-- C. RLS policies for direct reads (no write privileges are granted) ---------
GRANT SELECT ON TABLE public."Organization" TO authenticated;
CREATE POLICY org_member_select ON public."Organization"
  FOR SELECT TO authenticated USING (app.is_org_member(id));

GRANT SELECT ON TABLE public."Membership" TO authenticated;
CREATE POLICY membership_same_org_select ON public."Membership"
  FOR SELECT TO authenticated USING (app.is_org_member("organizationId"));

-- Invitations: admins/owners only, and never the token hash.
GRANT SELECT (id, "organizationId", email, role, "invitedById", "createdAt", "expiresAt",
              "acceptedAt", "acceptedById", "revokedAt")
  ON TABLE public."OrganizationInvitation" TO authenticated;
CREATE POLICY invitation_admin_select ON public."OrganizationInvitation"
  FOR SELECT TO authenticated USING (app.has_org_role("organizationId", ARRAY['owner', 'admin']));

-- Meetings: organizer while still a member, org owners/admins, active participants.
-- The organizer's private prepNotes column is not granted.
GRANT SELECT (id, "organizationId", "userId", "calendarEventId", title, purpose, status,
              "scheduledStartUtc", "agendaJson", source, origin, "seriesId", "occurrenceIndex",
              "meetingKind", "createdAt", "updatedAt")
  ON TABLE public."MeetingRecord" TO authenticated;
CREATE POLICY meeting_tenant_select ON public."MeetingRecord"
  FOR SELECT TO authenticated USING (
    ("userId" = (SELECT auth.uid())::text AND app.is_org_member("organizationId"))
    OR app.has_org_role("organizationId", ARRAY['owner', 'admin'])
    OR app.is_meeting_participant(id)
  );

-- Calendar events: the owner, while a member of the event's organization.
GRANT SELECT ON TABLE public."CalendarEvent" TO authenticated;
CREATE POLICY calendar_event_owner_select ON public."CalendarEvent"
  FOR SELECT TO authenticated USING (
    "ownerUserId" = (SELECT auth.uid())::text AND app.is_org_member("orgId")
  );

-- D. Lifecycle -------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.handle_auth_user_deleted()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  -- Personal workspaces where this user is the only member go with the account.
  DELETE FROM public."Organization" o
  WHERE o.personal
    AND EXISTS (SELECT 1 FROM public."Membership" m WHERE m."organizationId" = o.id AND m."userId" = OLD.id::text)
    AND NOT EXISTS (SELECT 1 FROM public."Membership" m WHERE m."organizationId" = o.id AND m."userId" <> OLD.id::text);
  DELETE FROM public."User" WHERE id = OLD.id::text;
  RETURN OLD;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.handle_auth_user_deleted() FROM PUBLIC, anon, authenticated;
