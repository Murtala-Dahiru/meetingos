-- AlterTable
ALTER TABLE "MeetingChatMessage" ADD COLUMN "refId" TEXT;
ALTER TABLE "MeetingChatMessage" ADD COLUMN "refType" TEXT;

-- CreateTable
CREATE TABLE "MeetingSeries" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT '',
    "ownerId" TEXT NOT NULL,
    "recurrence" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "MeetingWorkspace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "defaultMode" TEXT NOT NULL DEFAULT 'conversation',
    "activeAgendaItemId" TEXT,
    "timerJson" TEXT NOT NULL DEFAULT 'null',
    "facilitatorUserId" TEXT,
    "canvasFocusFrameId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingWorkspace_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingAgendaItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "presenterUserId" TEXT,
    "presenterName" TEXT NOT NULL DEFAULT '',
    "timeAllocationMin" INTEGER,
    "priority" TEXT NOT NULL DEFAULT 'normal',
    "status" TEXT NOT NULL DEFAULT 'planned',
    "notes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingAgendaItem_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingDocument" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL DEFAULT '',
    "storageKey" TEXT,
    "mimeType" TEXT NOT NULL DEFAULT '',
    "fileSizeBytes" BIGINT,
    "accessLevel" TEXT NOT NULL DEFAULT 'participants',
    "pinned" BOOLEAN NOT NULL DEFAULT false,
    "uploadedById" TEXT,
    "uploaderName" TEXT NOT NULL DEFAULT '',
    "agendaItemId" TEXT,
    "decisionId" TEXT,
    "actionId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "meetingDecisionId" TEXT,
    CONSTRAINT "MeetingDocument_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingDocument_agendaItemId_fkey" FOREIGN KEY ("agendaItemId") REFERENCES "MeetingAgendaItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MeetingDocument_meetingDecisionId_fkey" FOREIGN KEY ("meetingDecisionId") REFERENCES "MeetingDecision" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingDocAnnotation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "documentId" TEXT NOT NULL,
    "page" INTEGER NOT NULL DEFAULT 1,
    "kind" TEXT NOT NULL,
    "dataJson" TEXT NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingDocAnnotation_documentId_fkey" FOREIGN KEY ("documentId") REFERENCES "MeetingDocument" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingNoteDoc" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'shared',
    "ownerId" TEXT,
    "category" TEXT NOT NULL DEFAULT 'meeting',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingNoteDoc_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingNoteBlock" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "docId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "type" TEXT NOT NULL DEFAULT 'paragraph',
    "text" TEXT NOT NULL DEFAULT '',
    "checked" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,
    "updatedById" TEXT,
    "updatedByName" TEXT NOT NULL DEFAULT '',
    "deletedAt" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingNoteBlock_docId_fkey" FOREIGN KEY ("docId") REFERENCES "MeetingNoteDoc" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingNoteSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "docId" TEXT NOT NULL,
    "blocksJson" TEXT NOT NULL,
    "savedById" TEXT,
    "savedByName" TEXT NOT NULL,
    "label" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingNoteSnapshot_docId_fkey" FOREIGN KEY ("docId") REFERENCES "MeetingNoteDoc" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingCanvas" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "templateId" TEXT NOT NULL DEFAULT 'blank',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingCanvas_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingCanvasElement" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "canvasId" TEXT NOT NULL,
    "elementId" TEXT NOT NULL,
    "dataJson" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "deletedAt" DATETIME,
    "updatedById" TEXT,
    "updatedByName" TEXT NOT NULL DEFAULT '',
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingCanvasElement_canvasId_fkey" FOREIGN KEY ("canvasId") REFERENCES "MeetingCanvas" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingCanvasSnapshot" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "canvasId" TEXT NOT NULL,
    "elementsJson" TEXT NOT NULL,
    "savedByName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingCanvasSnapshot_canvasId_fkey" FOREIGN KEY ("canvasId") REFERENCES "MeetingCanvas" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingDecision" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "proposedById" TEXT,
    "proposedByName" TEXT NOT NULL DEFAULT '',
    "ownerId" TEXT,
    "ownerName" TEXT NOT NULL DEFAULT '',
    "agendaItemId" TEXT,
    "alternatives" TEXT NOT NULL DEFAULT '',
    "rationale" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "outcome" TEXT NOT NULL DEFAULT '',
    "decidedAt" DATETIME,
    "supersededById" TEXT,
    "votingMode" TEXT NOT NULL DEFAULT 'none',
    "anonymousVoting" BOOLEAN NOT NULL DEFAULT false,
    "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
    "visibility" TEXT NOT NULL DEFAULT 'open',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingDecision_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingDecision_agendaItemId_fkey" FOREIGN KEY ("agendaItemId") REFERENCES "MeetingAgendaItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DecisionApproval" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "decisionId" TEXT NOT NULL,
    "approverId" TEXT,
    "approverName" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DecisionApproval_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "MeetingDecision" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingAction" (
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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingAction_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingAction_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "MeetingDecision" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "MeetingAction_agendaItemId_fkey" FOREIGN KEY ("agendaItemId") REFERENCES "MeetingAgendaItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingActionEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "actionId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL,
    "text" TEXT NOT NULL DEFAULT '',
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingActionEvent_actionId_fkey" FOREIGN KEY ("actionId") REFERENCES "MeetingAction" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingPoll" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'multiple',
    "optionsJson" TEXT NOT NULL DEFAULT '[]',
    "anonymous" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'open',
    "deadlineAt" DATETIME,
    "closedAt" DATETIME,
    "createdById" TEXT,
    "createdByName" TEXT NOT NULL,
    "decisionId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingPoll_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingPoll_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "MeetingDecision" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingPollVote" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "pollId" TEXT NOT NULL,
    "voterKey" TEXT NOT NULL,
    "voterName" TEXT NOT NULL DEFAULT '',
    "optionId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingPollVote_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "MeetingPoll" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingQuestion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "authorId" TEXT,
    "authorName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "answeredAt" DATETIME,
    "agendaItemId" TEXT,
    "upvotes" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingQuestion_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingQuestion_agendaItemId_fkey" FOREIGN KEY ("agendaItemId") REFERENCES "MeetingAgendaItem" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingParkingItem" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "raisedById" TEXT,
    "raisedByName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'parked',
    "convertedKind" TEXT,
    "convertedId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingParkingItem_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingRoomEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "actorId" TEXT,
    "actorName" TEXT NOT NULL DEFAULT '',
    "text" TEXT NOT NULL DEFAULT '',
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingRoomEvent_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingOutcome" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "summary" TEXT NOT NULL DEFAULT '',
    "followUpStatus" TEXT NOT NULL DEFAULT 'none',
    "followUpSentAt" DATETIME,
    "reviewJson" TEXT NOT NULL DEFAULT '{}',
    "reviewedAt" DATETIME,
    "recapConversationId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingOutcome_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_MeetingRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "calendarEventId" TEXT,
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "scheduledStartUtc" DATETIME,
    "agendaJson" TEXT NOT NULL DEFAULT '[]',
    "prepNotes" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'calendar',
    "origin" TEXT NOT NULL DEFAULT 'scheduled',
    "seriesId" TEXT,
    "occurrenceIndex" INTEGER,
    "meetingKind" TEXT NOT NULL DEFAULT 'team',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingRecord_calendarEventId_fkey" FOREIGN KEY ("calendarEventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingRecord_seriesId_fkey" FOREIGN KEY ("seriesId") REFERENCES "MeetingSeries" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_MeetingRecord" ("agendaJson", "calendarEventId", "createdAt", "id", "origin", "prepNotes", "purpose", "scheduledStartUtc", "source", "status", "title", "updatedAt", "userId") SELECT "agendaJson", "calendarEventId", "createdAt", "id", "origin", "prepNotes", "purpose", "scheduledStartUtc", "source", "status", "title", "updatedAt", "userId" FROM "MeetingRecord";
DROP TABLE "MeetingRecord";
ALTER TABLE "new_MeetingRecord" RENAME TO "MeetingRecord";
CREATE UNIQUE INDEX "MeetingRecord_calendarEventId_key" ON "MeetingRecord"("calendarEventId");
CREATE INDEX "MeetingRecord_userId_scheduledStartUtc_idx" ON "MeetingRecord"("userId", "scheduledStartUtc");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "MeetingSeries_ownerId_idx" ON "MeetingSeries"("ownerId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingWorkspace_meetingRecordId_key" ON "MeetingWorkspace"("meetingRecordId");

-- CreateIndex
CREATE INDEX "MeetingWorkspace_meetingRecordId_idx" ON "MeetingWorkspace"("meetingRecordId");

-- CreateIndex
CREATE INDEX "MeetingAgendaItem_meetingRecordId_position_idx" ON "MeetingAgendaItem"("meetingRecordId", "position");

-- CreateIndex
CREATE INDEX "MeetingDocument_meetingRecordId_idx" ON "MeetingDocument"("meetingRecordId");

-- CreateIndex
CREATE INDEX "MeetingDocAnnotation_documentId_page_idx" ON "MeetingDocAnnotation"("documentId", "page");

-- CreateIndex
CREATE INDEX "MeetingNoteDoc_meetingRecordId_visibility_idx" ON "MeetingNoteDoc"("meetingRecordId", "visibility");

-- CreateIndex
CREATE INDEX "MeetingNoteBlock_docId_position_idx" ON "MeetingNoteBlock"("docId", "position");

-- CreateIndex
CREATE INDEX "MeetingNoteSnapshot_docId_createdAt_idx" ON "MeetingNoteSnapshot"("docId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingCanvas_meetingRecordId_key" ON "MeetingCanvas"("meetingRecordId");

-- CreateIndex
CREATE INDEX "MeetingCanvas_meetingRecordId_idx" ON "MeetingCanvas"("meetingRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingCanvasElement_canvasId_elementId_key" ON "MeetingCanvasElement"("canvasId", "elementId");

-- CreateIndex
CREATE INDEX "MeetingCanvasSnapshot_canvasId_createdAt_idx" ON "MeetingCanvasSnapshot"("canvasId", "createdAt");

-- CreateIndex
CREATE INDEX "MeetingDecision_meetingRecordId_status_idx" ON "MeetingDecision"("meetingRecordId", "status");

-- CreateIndex
CREATE INDEX "DecisionApproval_decisionId_createdAt_idx" ON "DecisionApproval"("decisionId", "createdAt");

-- CreateIndex
CREATE INDEX "MeetingAction_meetingRecordId_status_idx" ON "MeetingAction"("meetingRecordId", "status");

-- CreateIndex
CREATE INDEX "MeetingAction_ownerId_idx" ON "MeetingAction"("ownerId");

-- CreateIndex
CREATE INDEX "MeetingActionEvent_actionId_createdAt_idx" ON "MeetingActionEvent"("actionId", "createdAt");

-- CreateIndex
CREATE INDEX "MeetingPoll_meetingRecordId_status_idx" ON "MeetingPoll"("meetingRecordId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingPollVote_pollId_voterKey_key" ON "MeetingPollVote"("pollId", "voterKey");

-- CreateIndex
CREATE INDEX "MeetingQuestion_meetingRecordId_status_idx" ON "MeetingQuestion"("meetingRecordId", "status");

-- CreateIndex
CREATE INDEX "MeetingParkingItem_meetingRecordId_status_idx" ON "MeetingParkingItem"("meetingRecordId", "status");

-- CreateIndex
CREATE INDEX "MeetingRoomEvent_meetingRecordId_createdAt_idx" ON "MeetingRoomEvent"("meetingRecordId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingOutcome_meetingRecordId_key" ON "MeetingOutcome"("meetingRecordId");

-- CreateIndex
CREATE INDEX "MeetingOutcome_meetingRecordId_idx" ON "MeetingOutcome"("meetingRecordId");
