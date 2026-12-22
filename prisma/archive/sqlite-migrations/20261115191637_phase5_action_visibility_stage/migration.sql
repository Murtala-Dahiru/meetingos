-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_MeetingAction" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "ownerId" TEXT,
    "ownerName" TEXT NOT NULL DEFAULT '',
    "creatorId" TEXT,
    "creatorName" TEXT NOT NULL DEFAULT '',
    "dueAt" DATETIME,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "blockedReason" TEXT NOT NULL DEFAULT '',
    "completionNote" TEXT NOT NULL DEFAULT '',
    "completedAt" DATETIME,
    "completedById" TEXT,
    "decisionId" TEXT,
    "agendaItemId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'human',
    "reopenedCount" INTEGER NOT NULL DEFAULT 0,
    "visibility" TEXT NOT NULL DEFAULT 'open',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingAction_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingAction_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "MeetingDecision" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MeetingAction_agendaItemId_fkey" FOREIGN KEY ("agendaItemId") REFERENCES "MeetingAgendaItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_MeetingAction" ("agendaItemId", "blockedReason", "completedAt", "completedById", "completionNote", "createdAt", "creatorId", "creatorName", "decisionId", "description", "dueAt", "id", "meetingRecordId", "ownerId", "ownerName", "priority", "reopenedCount", "source", "status", "title", "updatedAt") SELECT "agendaItemId", "blockedReason", "completedAt", "completedById", "completionNote", "createdAt", "creatorId", "creatorName", "decisionId", "description", "dueAt", "id", "meetingRecordId", "ownerId", "ownerName", "priority", "reopenedCount", "source", "status", "title", "updatedAt" FROM "MeetingAction";
DROP TABLE "MeetingAction";
ALTER TABLE "new_MeetingAction" RENAME TO "MeetingAction";
CREATE INDEX "MeetingAction_meetingRecordId_status_idx" ON "MeetingAction"("meetingRecordId", "status");
CREATE INDEX "MeetingAction_ownerId_idx" ON "MeetingAction"("ownerId");
CREATE TABLE "new_MeetingWorkspace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "defaultMode" TEXT NOT NULL DEFAULT 'conversation',
    "activeAgendaItemId" TEXT,
    "timerJson" TEXT NOT NULL DEFAULT 'null',
    "facilitatorUserId" TEXT,
    "canvasFocusFrameId" TEXT,
    "stageJson" TEXT NOT NULL DEFAULT 'null',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingWorkspace_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_MeetingWorkspace" ("activeAgendaItemId", "canvasFocusFrameId", "createdAt", "defaultMode", "facilitatorUserId", "id", "meetingRecordId", "timerJson", "updatedAt") SELECT "activeAgendaItemId", "canvasFocusFrameId", "createdAt", "defaultMode", "facilitatorUserId", "id", "meetingRecordId", "timerJson", "updatedAt" FROM "MeetingWorkspace";
DROP TABLE "MeetingWorkspace";
ALTER TABLE "new_MeetingWorkspace" RENAME TO "MeetingWorkspace";
CREATE UNIQUE INDEX "MeetingWorkspace_meetingRecordId_key" ON "MeetingWorkspace"("meetingRecordId");
CREATE INDEX "MeetingWorkspace_meetingRecordId_idx" ON "MeetingWorkspace"("meetingRecordId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
