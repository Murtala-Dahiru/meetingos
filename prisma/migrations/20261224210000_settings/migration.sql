-- Settings 2.0: preferences that follow the account, an organization's profile
-- and rules, and memberships on hold. Only new tables: nothing that exists is changed.

CREATE TABLE "AccountPreference" (
    "userId" TEXT NOT NULL,
    "theme" TEXT NOT NULL DEFAULT 'system',
    "contrast" TEXT NOT NULL DEFAULT 'normal',
    "textSize" TEXT NOT NULL DEFAULT 'normal',
    "motion" TEXT NOT NULL DEFAULT 'system',
    "timeFormat" TEXT NOT NULL DEFAULT '12h',
    "weekStart" TEXT NOT NULL DEFAULT 'monday',
    "startPage" TEXT NOT NULL DEFAULT 'home',
    "homeJson" TEXT NOT NULL DEFAULT '{}',
    "meetingJson" TEXT NOT NULL DEFAULT '{}',
    "chatJson" TEXT NOT NULL DEFAULT '{}',
    "notificationsJson" TEXT NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AccountPreference_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "OrganizationProfile" (
    "organizationId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL DEFAULT '',
    "website" TEXT NOT NULL DEFAULT '',
    "country" TEXT NOT NULL DEFAULT '',
    "timeZone" TEXT NOT NULL DEFAULT '',
    "logoKey" TEXT,
    "logoMimeType" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationProfile_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE "OrganizationPolicy" (
    "organizationId" TEXT NOT NULL,
    "aiEnabled" BOOLEAN NOT NULL DEFAULT true,
    "guestsInMeetings" BOOLEAN NOT NULL DEFAULT true,
    "requireWaitingRoom" BOOLEAN NOT NULL DEFAULT false,
    "allowRecording" BOOLEAN NOT NULL DEFAULT true,
    "allowTranscription" BOOLEAN NOT NULL DEFAULT true,
    "contactSharing" BOOLEAN NOT NULL DEFAULT true,
    "inviteDomains" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationPolicy_pkey" PRIMARY KEY ("organizationId")
);

CREATE TABLE "SuspendedMember" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "title" TEXT,
    "restoreJson" TEXT NOT NULL DEFAULT '{}',
    "suspendedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SuspendedMember_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SuspendedMember_userId_idx" ON "SuspendedMember"("userId");

CREATE UNIQUE INDEX "SuspendedMember_organizationId_userId_key" ON "SuspendedMember"("organizationId", "userId");

ALTER TABLE "AccountPreference" ADD CONSTRAINT "AccountPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrganizationProfile" ADD CONSTRAINT "OrganizationProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrganizationPolicy" ADD CONSTRAINT "OrganizationPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SuspendedMember" ADD CONSTRAINT "SuspendedMember_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SuspendedMember" ADD CONSTRAINT "SuspendedMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Browser roles get nothing: all access goes through the server.
ALTER TABLE "AccountPreference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationPolicy" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SuspendedMember" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "AccountPreference", "OrganizationProfile", "OrganizationPolicy", "SuspendedMember" FROM anon, authenticated;

-- GUARDS START
-- Nobody gets back in past a suspension, whichever way a membership is made.
CREATE OR REPLACE FUNCTION suspended_member_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "SuspendedMember" WHERE "organizationId" = NEW."organizationId" AND "userId" = NEW."userId") THEN
    RAISE EXCEPTION 'tenant_violation: this membership is suspended' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER suspended_member_guard BEFORE INSERT ON "Membership" FOR EACH ROW EXECUTE FUNCTION suspended_member_guard();
-- GUARDS END
REVOKE EXECUTE ON FUNCTION suspended_member_guard() FROM PUBLIC, anon, authenticated;
