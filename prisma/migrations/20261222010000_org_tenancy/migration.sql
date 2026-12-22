-- Checkpoint 2: organization tenancy (additive). See docs/TENANCY-ARCHITECTURE.md.
-- Order: add nullable columns → backfill → enforce NOT NULL / FKs.

-- 1. Organization metadata
ALTER TABLE "Organization"
  ADD COLUMN "createdById" TEXT,
  ADD COLUMN "personal" BOOLEAN NOT NULL DEFAULT false;

-- Existing personal workspaces: single-member orgs created at provisioning.
UPDATE "Organization" o
SET "personal" = true,
    "createdById" = (SELECT m."userId" FROM "Membership" m WHERE m."organizationId" = o.id LIMIT 1)
WHERE o.name = 'Personal Workspace'
  AND (SELECT count(*) FROM "Membership" m WHERE m."organizationId" = o.id) = 1;

-- 2. Audit trail per organization
ALTER TABLE "AuditEvent" ADD COLUMN "organizationId" TEXT;

-- 3. Meetings become tenant-owned. Backfill: organizer's personal workspace,
--    else their earliest membership.
ALTER TABLE "MeetingRecord" ADD COLUMN "organizationId" TEXT;

UPDATE "MeetingRecord" r
SET "organizationId" = COALESCE(
  (SELECT m."organizationId" FROM "Membership" m JOIN "Organization" o ON o.id = m."organizationId"
    WHERE m."userId" = r."userId" AND o.personal ORDER BY m."createdAt" LIMIT 1),
  (SELECT m."organizationId" FROM "Membership" m WHERE m."userId" = r."userId" ORDER BY m."createdAt" LIMIT 1)
)
WHERE r."organizationId" IS NULL;

-- A meeting linked to a calendar event belongs to the event's organization.
UPDATE "MeetingRecord" r
SET "organizationId" = e."orgId"
FROM "CalendarEvent" e
WHERE r."calendarEventId" = e.id AND EXISTS (SELECT 1 FROM "Organization" o WHERE o.id = e."orgId");

ALTER TABLE "MeetingRecord" ALTER COLUMN "organizationId" SET NOT NULL;

-- 4. Calendar events / bookings: repair org ids that point at no organization
--    (calendar sync previously wrote 'unknown') before adding foreign keys.
UPDATE "CalendarEvent" e
SET "orgId" = (SELECT m."organizationId" FROM "Membership" m JOIN "Organization" o ON o.id = m."organizationId"
               WHERE m."userId" = e."ownerUserId" ORDER BY o.personal DESC, m."createdAt" LIMIT 1)
WHERE NOT EXISTS (SELECT 1 FROM "Organization" o WHERE o.id = e."orgId");

UPDATE "Booking" b
SET "orgId" = e."orgId"
FROM "CalendarEvent" e
WHERE b."eventId" = e.id AND NOT EXISTS (SELECT 1 FROM "Organization" o WHERE o.id = b."orgId");

-- 5. Invitations
CREATE TABLE "OrganizationInvitation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "tokenHash" TEXT NOT NULL,
    "invitedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "OrganizationInvitation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "OrganizationInvitation_role_check" CHECK ("role" IN ('owner', 'admin', 'member'))
);
ALTER TABLE "OrganizationInvitation" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "OrganizationInvitation" FROM anon, authenticated;

-- Membership roles are a closed set.
ALTER TABLE "Membership" ADD CONSTRAINT "Membership_role_check" CHECK ("role" IN ('owner', 'admin', 'member'));

-- 6. Indexes
CREATE UNIQUE INDEX "OrganizationInvitation_tokenHash_key" ON "OrganizationInvitation"("tokenHash");
CREATE INDEX "OrganizationInvitation_organizationId_createdAt_idx" ON "OrganizationInvitation"("organizationId", "createdAt");
CREATE INDEX "OrganizationInvitation_email_idx" ON "OrganizationInvitation"("email");
CREATE INDEX "AuditEvent_organizationId_createdAt_idx" ON "AuditEvent"("organizationId", "createdAt");
CREATE INDEX "MeetingRecord_organizationId_scheduledStartUtc_idx" ON "MeetingRecord"("organizationId", "scheduledStartUtc");

-- 7. Foreign keys
ALTER TABLE "OrganizationInvitation" ADD CONSTRAINT "OrganizationInvitation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AuditEvent" ADD CONSTRAINT "AuditEvent_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CalendarEvent" ADD CONSTRAINT "CalendarEvent_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MeetingRecord" ADD CONSTRAINT "MeetingRecord_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- 8. Indexes on tenant foreign keys (lookups and cascades)
CREATE INDEX "CalendarEvent_orgId_idx" ON "CalendarEvent"("orgId");
CREATE INDEX "Booking_orgId_idx" ON "Booking"("orgId");
