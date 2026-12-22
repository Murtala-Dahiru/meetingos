-- MeetingOS security baseline for Supabase.
--
-- Application data is read and written only by the Next.js server through
-- Prisma (role `postgres`, table owner), where every query is scoped and
-- authorized in code. Supabase also exposes the `public` schema over its Data
-- API (PostgREST) to the `anon` and `authenticated` roles using the
-- publishable key. Without this migration every row would be readable by any
-- browser holding that public key.
--
-- 1. Enable RLS on every table (no policy = no access for API roles).
-- 2. Revoke table/sequence/function privileges from API roles.
-- 3. Make the revoke the default for objects created later.
-- 4. Grant narrowly-scoped, owner-only SELECT where the browser needs a
--    direct channel (Realtime notifications), enforced by RLS on auth.uid().

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon, authenticated', r.tablename);
  END LOOP;
END $$;

REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM anon, authenticated;

-- Owner-only read of one's own notifications (for Realtime postgres_changes).
GRANT SELECT ON TABLE public."Notification" TO authenticated;
CREATE POLICY "notification_owner_select" ON public."Notification"
  FOR SELECT TO authenticated
  USING ("userId" = (SELECT auth.uid())::text);

-- Owner-only read of one's own profile row.
GRANT SELECT ON TABLE public."User" TO authenticated;
CREATE POLICY "user_self_select" ON public."User"
  FOR SELECT TO authenticated
  USING (id = (SELECT auth.uid())::text);
