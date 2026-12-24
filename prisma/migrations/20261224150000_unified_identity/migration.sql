-- Unified identity: what registered people say about themselves, links between
-- contacts and accounts, sharing, invitations, address books and teams.
-- Additive: two empty columns and new tables. No existing row is changed.

ALTER TABLE "Membership" ADD COLUMN     "title" TEXT;

ALTER TABLE "Contact" ADD COLUMN     "website" TEXT;

CREATE TABLE "PersonProfile" (
    "userId" TEXT NOT NULL,
    "handle" TEXT NOT NULL,
    "preferredName" TEXT,
    "headline" TEXT,
    "bio" TEXT,
    "title" TEXT,
    "organizationName" TEXT,
    "location" TEXT,
    "website" TEXT,
    "phone" TEXT,
    "aboutAudience" TEXT NOT NULL DEFAULT 'organization',
    "emailAudience" TEXT NOT NULL DEFAULT 'organization',
    "phoneAudience" TEXT NOT NULL DEFAULT 'connections',
    "discoverable" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonProfile_pkey" PRIMARY KEY ("userId")
);

CREATE TABLE "PersonIdentity" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "matchable" BOOLEAN NOT NULL DEFAULT false,
    "verifiedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonIdentity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ContactLink" (
    "id" TEXT NOT NULL,
    "ownerId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'linked',
    "basis" TEXT NOT NULL DEFAULT 'address',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContactLink_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ContactShare" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "sharedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactShare_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ContactInvitation" (
    "id" TEXT NOT NULL,
    "inviterId" TEXT NOT NULL,
    "contactId" TEXT,
    "email" TEXT NOT NULL,
    "personId" TEXT,
    "name" TEXT NOT NULL DEFAULT '',
    "message" TEXT NOT NULL DEFAULT '',
    "tokenHash" TEXT NOT NULL,
    "delivery" TEXT NOT NULL DEFAULT 'link',
    "sentAt" TIMESTAMP(3),
    "sendCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "declinedAt" TIMESTAMP(3),
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "acceptedEmail" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "ContactInvitation_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "ContactConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'connected',
    "accessTokenCipher" TEXT,
    "refreshTokenCipher" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "grantedScopes" TEXT NOT NULL DEFAULT '',
    "lastImportAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContactConnection_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrganizationTeam" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "OrganizationTeam_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "OrganizationTeamMember" (
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "isLead" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrganizationTeamMember_pkey" PRIMARY KEY ("teamId","userId")
);

CREATE UNIQUE INDEX "PersonProfile_handle_key" ON "PersonProfile"("handle");

CREATE INDEX "PersonIdentity_value_idx" ON "PersonIdentity"("value");

CREATE UNIQUE INDEX "PersonIdentity_userId_value_key" ON "PersonIdentity"("userId", "value");

CREATE INDEX "ContactLink_ownerId_personId_idx" ON "ContactLink"("ownerId", "personId");

CREATE INDEX "ContactLink_personId_idx" ON "ContactLink"("personId");

CREATE UNIQUE INDEX "ContactLink_contactId_personId_key" ON "ContactLink"("contactId", "personId");

CREATE INDEX "ContactShare_organizationId_createdAt_idx" ON "ContactShare"("organizationId", "createdAt");

CREATE UNIQUE INDEX "ContactShare_contactId_organizationId_key" ON "ContactShare"("contactId", "organizationId");

CREATE UNIQUE INDEX "ContactInvitation_tokenHash_key" ON "ContactInvitation"("tokenHash");

CREATE INDEX "ContactInvitation_inviterId_createdAt_idx" ON "ContactInvitation"("inviterId", "createdAt");

CREATE INDEX "ContactInvitation_email_idx" ON "ContactInvitation"("email");

CREATE INDEX "ContactInvitation_acceptedById_idx" ON "ContactInvitation"("acceptedById");

CREATE INDEX "ContactInvitation_contactId_idx" ON "ContactInvitation"("contactId");

CREATE UNIQUE INDEX "ContactConnection_userId_provider_key" ON "ContactConnection"("userId", "provider");

CREATE UNIQUE INDEX "OrganizationTeam_organizationId_nameKey_key" ON "OrganizationTeam"("organizationId", "nameKey");

CREATE INDEX "OrganizationTeamMember_userId_idx" ON "OrganizationTeamMember"("userId");

ALTER TABLE "PersonProfile" ADD CONSTRAINT "PersonProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PersonIdentity" ADD CONSTRAINT "PersonIdentity_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactLink" ADD CONSTRAINT "ContactLink_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactLink" ADD CONSTRAINT "ContactLink_personId_fkey" FOREIGN KEY ("personId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactLink" ADD CONSTRAINT "ContactLink_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactShare" ADD CONSTRAINT "ContactShare_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactShare" ADD CONSTRAINT "ContactShare_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactShare" ADD CONSTRAINT "ContactShare_sharedById_fkey" FOREIGN KEY ("sharedById") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactInvitation" ADD CONSTRAINT "ContactInvitation_inviterId_fkey" FOREIGN KEY ("inviterId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactInvitation" ADD CONSTRAINT "ContactInvitation_acceptedById_fkey" FOREIGN KEY ("acceptedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ContactInvitation" ADD CONSTRAINT "ContactInvitation_personId_fkey" FOREIGN KEY ("personId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ContactInvitation" ADD CONSTRAINT "ContactInvitation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "ContactConnection" ADD CONSTRAINT "ContactConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrganizationTeam" ADD CONSTRAINT "OrganizationTeam_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrganizationTeamMember" ADD CONSTRAINT "OrganizationTeamMember_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "OrganizationTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "OrganizationTeamMember" ADD CONSTRAINT "OrganizationTeamMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Everybody gets a username, made from their name and never from their address.
WITH named AS (
  SELECT "id", "createdAt",
    coalesce(nullif(rtrim(left(trim(both '.' from regexp_replace(lower(regexp_replace(normalize("name", NFKD), '[\u0300-\u036f]', '', 'g')), '[^a-z0-9]+', '.', 'g')), 24), '.'), ''), 'person') AS base
  FROM "User"
), numbered AS (
  SELECT "id", CASE WHEN length(base) < 3 THEN 'person.' || base ELSE base END AS base,
    row_number() OVER (PARTITION BY CASE WHEN length(base) < 3 THEN 'person.' || base ELSE base END ORDER BY "createdAt", "id") AS n
  FROM named
)
INSERT INTO "PersonProfile" ("userId", "handle", "updatedAt")
SELECT "id", CASE WHEN n = 1 THEN base ELSE base || '-' || n END, now() FROM numbered
-- Reserved words: the application gives these people a name at their first visit.
WHERE base NOT IN ('admin', 'administrator', 'meetingos', 'support', 'help', 'system', 'security', 'root', 'me', 'you', 'everyone', 'here', 'channel', 'all', 'new', 'null', 'undefined')
ON CONFLICT DO NOTHING;

-- Browser roles get nothing: all access goes through the server.
ALTER TABLE "PersonProfile" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PersonIdentity" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactShare" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactInvitation" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationTeam" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "OrganizationTeamMember" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "PersonProfile", "PersonIdentity", "ContactLink", "ContactShare", "ContactInvitation", "ContactConnection", "OrganizationTeam", "OrganizationTeamMember" FROM anon, authenticated;

-- GUARDS START
-- ─────────────────────────────────────────────────────────────────────────────

CREATE INDEX "Contact_name_trgm_idx" ON "Contact" USING gin ("name" extensions.gin_trgm_ops);
CREATE INDEX "Contact_emailAddress_trgm_idx" ON "Contact" USING gin ("emailAddress" extensions.gin_trgm_ops);
CREATE INDEX "Contact_organization_trgm_idx" ON "Contact" USING gin ("organization" extensions.gin_trgm_ops);

ALTER TABLE "PersonProfile" ADD CONSTRAINT "PersonProfile_handle_check" CHECK ("handle" ~ '^[a-z0-9][a-z0-9._-]{1,28}[a-z0-9]$');
ALTER TABLE "PersonProfile" ADD CONSTRAINT "PersonProfile_audience_check" CHECK (
  "aboutAudience" IN ('public', 'organization', 'connections', 'private')
  AND "emailAudience" IN ('public', 'organization', 'connections', 'private')
  AND "phoneAudience" IN ('public', 'organization', 'connections', 'private'));
ALTER TABLE "PersonIdentity" ADD CONSTRAINT "PersonIdentity_value_check" CHECK ("value" = lower("value"));
ALTER TABLE "ContactLink" ADD CONSTRAINT "ContactLink_status_check" CHECK ("status" IN ('linked', 'declined') AND "basis" IN ('address', 'invitation', 'user'));
-- Nobody is connected before somebody accepted, or to themselves.
ALTER TABLE "ContactInvitation" ADD CONSTRAINT "ContactInvitation_accepted_check" CHECK (
  ("confirmedAt" IS NULL OR "acceptedAt" IS NOT NULL) AND ("acceptedById" IS NULL OR "acceptedById" <> "inviterId"));

-- An address stands for one person, a contact for one account, and an account is one contact per owner.
CREATE UNIQUE INDEX "PersonIdentity_matchable_key" ON "PersonIdentity"("value") WHERE "matchable";
CREATE UNIQUE INDEX "ContactLink_contact_linked_key" ON "ContactLink"("contactId") WHERE "status" = 'linked';
CREATE UNIQUE INDEX "ContactLink_owner_person_linked_key" ON "ContactLink"("ownerId", "personId") WHERE "status" = 'linked';

-- A link belongs to the owner of the contact and never points at the owner.
CREATE OR REPLACE FUNCTION contact_link_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW."personId" = NEW."ownerId" OR NOT EXISTS (SELECT 1 FROM "Contact" WHERE "id" = NEW."contactId" AND "userId" = NEW."ownerId") THEN
    RAISE EXCEPTION 'tenant_violation: this contact belongs to somebody else' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER contact_link_guard BEFORE INSERT OR UPDATE ON "ContactLink" FOR EACH ROW EXECUTE FUNCTION contact_link_guard();

-- Only the owner shares a contact, and only with an organization they are in.
CREATE OR REPLACE FUNCTION contact_share_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "Contact" WHERE "id" = NEW."contactId" AND "userId" = NEW."sharedById") OR NOT EXISTS (
    SELECT 1 FROM "Membership" m JOIN "Organization" o ON o."id" = m."organizationId"
    WHERE m."organizationId" = NEW."organizationId" AND m."userId" = NEW."sharedById" AND NOT o."personal"
  ) THEN
    RAISE EXCEPTION 'tenant_violation: this contact cannot be shared here' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER contact_share_guard BEFORE INSERT OR UPDATE ON "ContactShare" FOR EACH ROW EXECUTE FUNCTION contact_share_guard();

CREATE OR REPLACE FUNCTION team_member_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM "OrganizationTeam" t JOIN "Membership" m ON m."organizationId" = t."organizationId"
    WHERE t."id" = NEW."teamId" AND m."userId" = NEW."userId"
  ) THEN
    RAISE EXCEPTION 'tenant_violation: team member is not in the organization' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER team_member_guard BEFORE INSERT OR UPDATE ON "OrganizationTeamMember" FOR EACH ROW EXECUTE FUNCTION team_member_guard();

-- Whoever leaves takes their shared contacts along and leaves its teams.
CREATE OR REPLACE FUNCTION people_membership_ended() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  DELETE FROM "ContactShare" WHERE "organizationId" = OLD."organizationId" AND "sharedById" = OLD."userId";
  DELETE FROM "OrganizationTeamMember" s USING "OrganizationTeam" t
  WHERE t."id" = s."teamId" AND t."organizationId" = OLD."organizationId" AND s."userId" = OLD."userId";
  RETURN OLD;
END;
$$;
CREATE TRIGGER people_membership_ended AFTER DELETE ON "Membership" FOR EACH ROW EXECUTE FUNCTION people_membership_ended();

-- Without the mailbox that proved it, an address proves nothing.
CREATE OR REPLACE FUNCTION person_identity_ended() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  DELETE FROM "PersonIdentity" WHERE "accountId" = OLD."id";
  RETURN OLD;
END;
$$;
CREATE TRIGGER person_identity_ended AFTER DELETE ON "ConnectedAccount" FOR EACH ROW EXECUTE FUNCTION person_identity_ended();
-- GUARDS END
