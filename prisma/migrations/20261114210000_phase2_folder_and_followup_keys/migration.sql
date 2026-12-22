-- AlterTable
ALTER TABLE "FollowUp" ADD COLUMN "dedupeKey" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Conversation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "connectedAccountId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalThreadId" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "senderName" TEXT NOT NULL,
    "senderEmail" TEXT NOT NULL,
    "snippet" TEXT NOT NULL,
    "messageCount" INTEGER NOT NULL DEFAULT 0,
    "hasAttachments" BOOLEAN NOT NULL DEFAULT false,
    "lastMessageAt" DATETIME NOT NULL,
    "firstMessageAt" DATETIME NOT NULL,
    "folder" TEXT NOT NULL DEFAULT 'inbox',
    "sourceVersion" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Conversation_connectedAccountId_fkey" FOREIGN KEY ("connectedAccountId") REFERENCES "ConnectedAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_Conversation" ("connectedAccountId", "createdAt", "externalThreadId", "firstMessageAt", "hasAttachments", "id", "lastMessageAt", "messageCount", "provider", "senderEmail", "senderName", "snippet", "sourceVersion", "subject", "updatedAt", "userId") SELECT "connectedAccountId", "createdAt", "externalThreadId", "firstMessageAt", "hasAttachments", "id", "lastMessageAt", "messageCount", "provider", "senderEmail", "senderName", "snippet", "sourceVersion", "subject", "updatedAt", "userId" FROM "Conversation";
DROP TABLE "Conversation";
ALTER TABLE "new_Conversation" RENAME TO "Conversation";
CREATE INDEX "Conversation_userId_lastMessageAt_idx" ON "Conversation"("userId", "lastMessageAt");
CREATE INDEX "Conversation_userId_folder_lastMessageAt_idx" ON "Conversation"("userId", "folder", "lastMessageAt");
CREATE INDEX "Conversation_userId_connectedAccountId_lastMessageAt_idx" ON "Conversation"("userId", "connectedAccountId", "lastMessageAt");
CREATE UNIQUE INDEX "Conversation_connectedAccountId_externalThreadId_key" ON "Conversation"("connectedAccountId", "externalThreadId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "FollowUp_userId_dedupeKey_key" ON "FollowUp"("userId", "dedupeKey");

