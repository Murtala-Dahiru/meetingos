-- Phase 8: People & Relationships. Additive only: new columns, indexes and two tables.
-- AlterTable
ALTER TABLE "FollowUp" ADD COLUMN     "direction" TEXT NOT NULL DEFAULT 'mine',
ADD COLUMN     "reminderAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Contact" ADD COLUMN     "fieldSourcesJson" TEXT NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "SchedulingPreference" ADD COLUMN     "followUpReminders" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "ContactOrganization" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ContactNote" ADD COLUMN     "format" TEXT NOT NULL DEFAULT 'text',
ADD COLUMN     "organizationId" TEXT;

-- AlterTable
ALTER TABLE "ContactNoteVersion" ADD COLUMN     "format" TEXT NOT NULL DEFAULT 'text';

-- CreateTable
CREATE TABLE "ContactOrganizationTag" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactOrganizationTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContactDuplicateDismissal" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "contactAId" TEXT NOT NULL,
    "contactBId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ContactDuplicateDismissal_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ContactOrganizationTag_tagId_idx" ON "ContactOrganizationTag"("tagId");

-- CreateIndex
CREATE UNIQUE INDEX "ContactOrganizationTag_organizationId_tagId_key" ON "ContactOrganizationTag"("organizationId", "tagId");

-- CreateIndex
CREATE INDEX "ContactDuplicateDismissal_contactAId_idx" ON "ContactDuplicateDismissal"("contactAId");

-- CreateIndex
CREATE INDEX "ContactDuplicateDismissal_contactBId_idx" ON "ContactDuplicateDismissal"("contactBId");

-- CreateIndex
CREATE UNIQUE INDEX "ContactDuplicateDismissal_userId_contactAId_contactBId_key" ON "ContactDuplicateDismissal"("userId", "contactAId", "contactBId");

-- CreateIndex
CREATE INDEX "Contact_userId_lastInteractionAt_idx" ON "Contact"("userId", "lastInteractionAt");

-- CreateIndex
CREATE INDEX "Contact_userId_createdAt_idx" ON "Contact"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "ContactNote_organizationId_idx" ON "ContactNote"("organizationId");

-- AddForeignKey
ALTER TABLE "ContactNote" ADD CONSTRAINT "ContactNote_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactOrganizationTag" ADD CONSTRAINT "ContactOrganizationTag_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "ContactOrganization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactOrganizationTag" ADD CONSTRAINT "ContactOrganizationTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ContactTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactDuplicateDismissal" ADD CONSTRAINT "ContactDuplicateDismissal_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactDuplicateDismissal" ADD CONSTRAINT "ContactDuplicateDismissal_contactAId_fkey" FOREIGN KEY ("contactAId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContactDuplicateDismissal" ADD CONSTRAINT "ContactDuplicateDismissal_contactBId_fkey" FOREIGN KEY ("contactBId") REFERENCES "Contact"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Same rule as every other table: only the server reads and writes these.
ALTER TABLE "ContactOrganizationTag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ContactDuplicateDismissal" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "ContactOrganizationTag", "ContactDuplicateDismissal" FROM anon, authenticated;

-- Notes used to have a second home in "Contact"."notes". They become ordinary
-- private notes; the old column is left as it is and no longer read.
INSERT INTO "ContactNote" ("id", "contactId", "authorId", "visibility", "body", "format", "pinned", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, "id", "userId", 'private', "notes", 'text', false, "createdAt", "updatedAt"
FROM "Contact" WHERE "notes" IS NOT NULL AND btrim("notes") <> '';

-- Reminders now cover every follow-up. What was due before today stays quiet.
UPDATE "FollowUp" SET "reminderNotifiedAt" = now() WHERE "reminderNotifiedAt" IS NULL AND "dueAt" <= now();
