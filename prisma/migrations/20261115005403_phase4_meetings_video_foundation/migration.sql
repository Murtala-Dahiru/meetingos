-- CreateTable
CREATE TABLE "MeetingRoom" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "providerRoomId" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'livekit',
    "status" TEXT NOT NULL DEFAULT 'reserved',
    "endedAt" DATETIME,
    "expiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingRoom_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingParticipant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT NOT NULL,
    "userId" TEXT,
    "guestKey" TEXT,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'participant',
    "joinedAt" DATETIME,
    "leftAt" DATETIME,
    "canPublish" BOOLEAN NOT NULL DEFAULT true,
    "canPublishData" BOOLEAN NOT NULL DEFAULT true,
    "muteRequestedAt" DATETIME,
    "removedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingParticipant_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingSession" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'connecting',
    "identity" TEXT NOT NULL,
    "audioEnabled" BOOLEAN NOT NULL DEFAULT false,
    "videoEnabled" BOOLEAN NOT NULL DEFAULT false,
    "screenEnabled" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" DATETIME,
    "disconnectReason" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingSession_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingSession_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "MeetingParticipant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingAdmission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT NOT NULL,
    "userId" TEXT,
    "guestKey" TEXT,
    "name" TEXT NOT NULL,
    "state" TEXT NOT NULL DEFAULT 'waiting',
    "requestedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "admittedAt" DATETIME,
    "deniedAt" DATETIME,
    "removedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingAdmission_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingAccessPolicy" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "waitingRoomEnabled" BOOLEAN NOT NULL DEFAULT true,
    "passcodeHash" TEXT,
    "lockAtStart" BOOLEAN NOT NULL DEFAULT false,
    "guestsAllowed" BOOLEAN NOT NULL DEFAULT true,
    "screenSharePolicy" TEXT NOT NULL DEFAULT 'everyone',
    "chatPolicy" TEXT NOT NULL DEFAULT 'everyone',
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingAccessPolicy_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingInvitation" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "invitedByUserId" TEXT NOT NULL,
    "invitedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "respondedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingInvitation_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingChatMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT NOT NULL,
    "participantId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "seq" BIGINT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingChatMessage_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingChatMessage_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "MeetingParticipant" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingRecording" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT NOT NULL,
    "egressId" TEXT,
    "requestedByUserId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'requested',
    "startedAt" DATETIME,
    "endedAt" DATETIME,
    "durationMs" BIGINT,
    "storagePath" TEXT,
    "fileSizeBytes" BIGINT,
    "mimeType" TEXT NOT NULL DEFAULT 'video/mp4',
    "errorDetail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingRecording_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingTranscript" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT NOT NULL,
    "participantId" TEXT,
    "offsetMs" BIGINT NOT NULL,
    "text" TEXT NOT NULL,
    "final" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingTranscript_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingTranscript_participantId_fkey" FOREIGN KEY ("participantId") REFERENCES "MeetingParticipant" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingArtifact" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "contentJson" TEXT NOT NULL DEFAULT 'null',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingArtifact_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingAuditEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRoomId" TEXT,
    "actorUserId" TEXT,
    "action" TEXT NOT NULL,
    "outcome" TEXT NOT NULL DEFAULT 'success',
    "detailJson" TEXT NOT NULL DEFAULT '{}',
    "ip" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MeetingAuditEvent_meetingRoomId_fkey" FOREIGN KEY ("meetingRoomId") REFERENCES "MeetingRoom" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "MeetingRoom_meetingRecordId_key" ON "MeetingRoom"("meetingRecordId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingRoom_providerRoomId_key" ON "MeetingRoom"("providerRoomId");

-- CreateIndex
CREATE INDEX "MeetingRoom_status_idx" ON "MeetingRoom"("status");

-- CreateIndex
CREATE INDEX "MeetingParticipant_meetingRoomId_role_idx" ON "MeetingParticipant"("meetingRoomId", "role");

-- CreateIndex
CREATE INDEX "MeetingParticipant_userId_idx" ON "MeetingParticipant"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingParticipant_meetingRoomId_userId_key" ON "MeetingParticipant"("meetingRoomId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingParticipant_meetingRoomId_guestKey_key" ON "MeetingParticipant"("meetingRoomId", "guestKey");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingSession_identity_key" ON "MeetingSession"("identity");

-- CreateIndex
CREATE INDEX "MeetingSession_meetingRoomId_state_idx" ON "MeetingSession"("meetingRoomId", "state");

-- CreateIndex
CREATE INDEX "MeetingSession_participantId_idx" ON "MeetingSession"("participantId");

-- CreateIndex
CREATE INDEX "MeetingAdmission_meetingRoomId_state_idx" ON "MeetingAdmission"("meetingRoomId", "state");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingAdmission_meetingRoomId_guestKey_key" ON "MeetingAdmission"("meetingRoomId", "guestKey");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingAccessPolicy_meetingRecordId_key" ON "MeetingAccessPolicy"("meetingRecordId");

-- CreateIndex
CREATE INDEX "MeetingInvitation_email_idx" ON "MeetingInvitation"("email");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingInvitation_meetingRecordId_email_key" ON "MeetingInvitation"("meetingRecordId", "email");

-- CreateIndex
CREATE INDEX "MeetingChatMessage_meetingRoomId_createdAt_idx" ON "MeetingChatMessage"("meetingRoomId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingChatMessage_meetingRoomId_seq_key" ON "MeetingChatMessage"("meetingRoomId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingRecording_egressId_key" ON "MeetingRecording"("egressId");

-- CreateIndex
CREATE INDEX "MeetingRecording_meetingRoomId_status_idx" ON "MeetingRecording"("meetingRoomId", "status");

-- CreateIndex
CREATE INDEX "MeetingTranscript_meetingRoomId_offsetMs_idx" ON "MeetingTranscript"("meetingRoomId", "offsetMs");

-- CreateIndex
CREATE INDEX "MeetingArtifact_meetingRoomId_kind_idx" ON "MeetingArtifact"("meetingRoomId", "kind");

-- CreateIndex
CREATE INDEX "MeetingAuditEvent_meetingRoomId_createdAt_idx" ON "MeetingAuditEvent"("meetingRoomId", "createdAt");

-- CreateIndex
CREATE INDEX "MeetingAuditEvent_action_createdAt_idx" ON "MeetingAuditEvent"("action", "createdAt");
