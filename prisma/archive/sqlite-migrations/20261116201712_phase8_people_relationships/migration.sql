-- CreateTable
CREATE TABLE "ContactIdentity" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT 'work',
    "source" TEXT NOT NULL DEFAULT 'manual',
    "sourceRef" TEXT NOT NULL DEFAULT '',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "lastSeenAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContactIdentity_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContactOrganization" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameKey" TEXT NOT NULL,
    "website" TEXT,
    "industry" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "phone" TEXT,
    "email" TEXT,
    "location" TEXT,
    "logoToken" TEXT NOT NULL DEFAULT 'brand',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ContactOrganization_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContactAffiliation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contactId" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "startDate" DATETIME,
    "endDate" DATETIME,
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ContactAffiliation_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ContactAffiliation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "ContactOrganization" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContactTag" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "labelKey" TEXT NOT NULL,
    "colorToken" TEXT NOT NULL DEFAULT 'brand',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContactTag_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContactTagAssignment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contactId" TEXT NOT NULL,
    "tagId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContactTagAssignment_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ContactTagAssignment_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "ContactTag" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContactNote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "contactId" TEXT NOT NULL,
    "authorId" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'private',
    "body" TEXT NOT NULL,
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ContactNote_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContactNoteVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "noteId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "savedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContactNoteVersion_noteId_fkey" FOREIGN KEY ("noteId") REFERENCES "ContactNote" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ContactMergeRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "survivingContactId" TEXT NOT NULL,
    "mergedContactId" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT 'manual',
    "snapshotJson" TEXT NOT NULL,
    "mergedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversedAt" DATETIME,
    CONSTRAINT "ContactMergeRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Contact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "organization" TEXT,
    "title" TEXT,
    "isStarred" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "lastInteractionAt" DATETIME,
    "phone" TEXT,
    "location" TEXT,
    "avatarToken" TEXT NOT NULL DEFAULT 'brand',
    "archivedAt" DATETIME,
    "source" TEXT NOT NULL DEFAULT 'inbox',
    "mergedIntoId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Contact_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Contact_mergedIntoId_fkey" FOREIGN KEY ("mergedIntoId") REFERENCES "Contact" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Contact" ("createdAt", "emailAddress", "id", "isStarred", "lastInteractionAt", "name", "notes", "organization", "title", "updatedAt", "userId") SELECT "createdAt", "emailAddress", "id", "isStarred", "lastInteractionAt", "name", "notes", "organization", "title", "updatedAt", "userId" FROM "Contact";
DROP TABLE "Contact";
ALTER TABLE "new_Contact" RENAME TO "Contact";
CREATE INDEX "Contact_userId_isStarred_idx" ON "Contact"("userId", "isStarred");
CREATE INDEX "Contact_userId_archivedAt_idx" ON "Contact"("userId", "archivedAt");
CREATE INDEX "Contact_userId_name_idx" ON "Contact"("userId", "name");
CREATE UNIQUE INDEX "Contact_userId_emailAddress_key" ON "Contact"("userId", "emailAddress");
CREATE TABLE "new_FollowUp" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "conversationId" TEXT,
    "sourceMessageId" TEXT,
    "origin" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "dueAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'open',
    "snoozedUntil" DATETIME,
    "completedAt" DATETIME,
    "completionNotes" TEXT,
    "dedupeKey" TEXT,
    "contactId" TEXT,
    "reminderNotifiedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FollowUp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FollowUp_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE SET NULL ON UPDATE SET NULL,
    CONSTRAINT "FollowUp_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_FollowUp" ("completedAt", "completionNotes", "conversationId", "createdAt", "dedupeKey", "detail", "dueAt", "id", "origin", "snoozedUntil", "sourceMessageId", "status", "title", "updatedAt", "userId") SELECT "completedAt", "completionNotes", "conversationId", "createdAt", "dedupeKey", "detail", "dueAt", "id", "origin", "snoozedUntil", "sourceMessageId", "status", "title", "updatedAt", "userId" FROM "FollowUp";
DROP TABLE "FollowUp";
ALTER TABLE "new_FollowUp" RENAME TO "FollowUp";
CREATE INDEX "FollowUp_userId_status_dueAt_idx" ON "FollowUp"("userId", "status", "dueAt");
CREATE INDEX "FollowUp_userId_origin_status_idx" ON "FollowUp"("userId", "origin", "status");
CREATE INDEX "FollowUp_userId_contactId_idx" ON "FollowUp"("userId", "contactId");
CREATE UNIQUE INDEX "FollowUp_userId_dedupeKey_key" ON "FollowUp"("userId", "dedupeKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "ContactIdentity_contactId_idx" ON "ContactIdentity"("contactId");

-- CreateIndex
CREATE INDEX "ContactIdentity_userId_kind_idx" ON "ContactIdentity"("userId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "ContactIdentity_userId_kind_value_key" ON "ContactIdentity"("userId", "kind", "value");

-- CreateIndex
CREATE INDEX "ContactOrganization_userId_idx" ON "ContactOrganization"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ContactOrganization_userId_nameKey_key" ON "ContactOrganization"("userId", "nameKey");

-- CreateIndex
CREATE INDEX "ContactAffiliation_organizationId_idx" ON "ContactAffiliation"("organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ContactAffiliation_contactId_organizationId_key" ON "ContactAffiliation"("contactId", "organizationId");

-- CreateIndex
CREATE UNIQUE INDEX "ContactTag_userId_labelKey_key" ON "ContactTag"("userId", "labelKey");

-- CreateIndex
CREATE INDEX "ContactTagAssignment_tagId_idx" ON "ContactTagAssignment"("tagId");

-- CreateIndex
CREATE UNIQUE INDEX "ContactTagAssignment_contactId_tagId_key" ON "ContactTagAssignment"("contactId", "tagId");

-- CreateIndex
CREATE INDEX "ContactNote_contactId_updatedAt_idx" ON "ContactNote"("contactId", "updatedAt");

-- CreateIndex
CREATE INDEX "ContactNoteVersion_noteId_savedAt_idx" ON "ContactNoteVersion"("noteId", "savedAt");

-- CreateIndex
CREATE INDEX "ContactMergeRecord_userId_mergedAt_idx" ON "ContactMergeRecord"("userId", "mergedAt");

-- CreateIndex
CREATE INDEX "ContactMergeRecord_survivingContactId_idx" ON "ContactMergeRecord"("survivingContactId");
