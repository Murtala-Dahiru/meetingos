-- Make AISummary.conversationId nullable so workspace-level artifacts
-- (the daily briefing) can be cached without a conversation.

PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_AISummary" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "conversationId" TEXT,
    "kind" TEXT NOT NULL,
    "sourceVersion" TEXT NOT NULL,
    "engine" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "modelId" TEXT,
    "durationMs" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AISummary_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_AISummary" ("id","conversationId","kind","sourceVersion","engine","content","modelId","durationMs","createdAt")
SELECT "id","conversationId","kind","sourceVersion","engine","content","modelId","durationMs","createdAt" FROM "AISummary";
DROP TABLE "AISummary";
ALTER TABLE "new_AISummary" RENAME TO "AISummary";
CREATE UNIQUE INDEX "AISummary_conversationId_kind_sourceVersion_key" ON "AISummary"("conversationId", "kind", "sourceVersion");
PRAGMA foreign_keys=ON;
