-- AlterTable
ALTER TABLE "Notification" ADD COLUMN     "dedupeKey" TEXT,
ADD COLUMN     "sourceId" TEXT,
ADD COLUMN     "sourceItemId" TEXT;

-- AlterTable
ALTER TABLE "MeetingRecord" ADD COLUMN     "chatConversationId" TEXT;

-- CreateTable
CREATE TABLE "ChatConversation" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "visibility" TEXT NOT NULL DEFAULT 'private',
    "category" TEXT NOT NULL DEFAULT 'custom',
    "name" TEXT NOT NULL DEFAULT '',
    "nameKey" TEXT,
    "directKey" TEXT,
    "description" TEXT NOT NULL DEFAULT '',
    "topic" TEXT NOT NULL DEFAULT '',
    "imageFileId" TEXT,
    "spaceId" TEXT,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "postingPolicy" TEXT NOT NULL DEFAULT 'everyone',
    "invitePolicy" TEXT NOT NULL DEFAULT 'everyone',
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMember" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "kind" TEXT NOT NULL DEFAULT 'member',
    "historyFromSeq" INTEGER NOT NULL DEFAULT 0,
    "lastReadSeq" INTEGER NOT NULL DEFAULT 0,
    "deliveredSeq" INTEGER NOT NULL DEFAULT 0,
    "markedUnread" BOOLEAN NOT NULL DEFAULT false,
    "notify" TEXT NOT NULL DEFAULT 'all',
    "mutedUntil" TIMESTAMP(3),
    "pinnedAt" TIMESTAMP(3),
    "archivedAt" TIMESTAMP(3),
    "addedById" TEXT,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT,
    "senderName" TEXT NOT NULL,
    "kind" TEXT NOT NULL DEFAULT 'text',
    "body" TEXT NOT NULL DEFAULT '',
    "metaJson" TEXT NOT NULL DEFAULT '{}',
    "clientId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "anchorSeq" INTEGER NOT NULL,
    "revision" INTEGER NOT NULL,
    "threadRootId" TEXT,
    "alsoInMain" BOOLEAN NOT NULL DEFAULT false,
    "replyToId" TEXT,
    "replyCount" INTEGER NOT NULL DEFAULT 0,
    "lastReplyAt" TIMESTAMP(3),
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "pinnedAt" TIMESTAMP(3),
    "pinnedById" TEXT,
    "editedAt" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessageVersion" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessageVersion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatReaction" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "emoji" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatReaction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMention" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMention_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatSaved" (
    "id" TEXT NOT NULL,
    "messageId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatSaved_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatThreadFollow" (
    "id" TEXT NOT NULL,
    "rootId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "following" BOOLEAN NOT NULL DEFAULT true,
    "lastReadSeq" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatThreadFollow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatFile" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "uploaderId" TEXT,
    "uploaderName" TEXT NOT NULL DEFAULT '',
    "messageId" TEXT,
    "purpose" TEXT NOT NULL DEFAULT 'file',
    "fileName" TEXT NOT NULL,
    "extension" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "width" INTEGER,
    "height" INTEGER,
    "durationMs" INTEGER,
    "waveformJson" TEXT NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "removedAt" TIMESTAMP(3),

    CONSTRAINT "ChatFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatPolicy" (
    "organizationId" TEXT NOT NULL,
    "createPublicChannels" TEXT NOT NULL DEFAULT 'everyone',
    "createPrivateChannels" TEXT NOT NULL DEFAULT 'everyone',
    "inviteGuests" TEXT NOT NULL DEFAULT 'admins',
    "mentionEveryone" TEXT NOT NULL DEFAULT 'everyone',
    "deleteMessages" TEXT NOT NULL DEFAULT 'own',
    "editWindowMinutes" INTEGER,
    "retentionDays" INTEGER,
    "maxFileMb" INTEGER NOT NULL DEFAULT 50,
    "storageQuotaMb" INTEGER NOT NULL DEFAULT 5120,
    "aiEnabled" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatPolicy_pkey" PRIMARY KEY ("organizationId")
);

-- CreateTable
CREATE TABLE "ChatSpace" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "kind" TEXT NOT NULL DEFAULT 'client',
    "archivedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatSpace_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatGuest" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "company" TEXT NOT NULL DEFAULT '',
    "invitedById" TEXT,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatGuest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatInvite" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "conversationId" TEXT,
    "spaceId" TEXT,
    "email" TEXT NOT NULL,
    "company" TEXT NOT NULL DEFAULT '',
    "tokenHash" TEXT NOT NULL,
    "invitedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "acceptedAt" TIMESTAMP(3),
    "acceptedById" TEXT,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "ChatInvite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatCall" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "startedById" TEXT,
    "startedByName" TEXT NOT NULL,
    "media" TEXT NOT NULL DEFAULT 'audio',
    "status" TEXT NOT NULL DEFAULT 'ringing',
    "providerRoomId" TEXT NOT NULL,
    "activeKey" TEXT,
    "messageId" TEXT,
    "meetingRecordId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "answeredAt" TIMESTAMP(3),
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "ChatCall_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatCallParticipant" (
    "id" TEXT NOT NULL,
    "callId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ringing',
    "joinedAt" TIMESTAMP(3),
    "leftAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatCallParticipant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatProfile" (
    "userId" TEXT NOT NULL,
    "availability" TEXT NOT NULL DEFAULT 'auto',
    "availabilityUntil" TIMESTAMP(3),
    "statusEmoji" TEXT NOT NULL DEFAULT '',
    "statusText" TEXT NOT NULL DEFAULT '',
    "statusUntil" TIMESTAMP(3),
    "lastSeenAt" TIMESTAMP(3),
    "lastActiveAt" TIMESTAMP(3),
    "shareLastActive" BOOLEAN NOT NULL DEFAULT true,
    "readReceipts" BOOLEAN NOT NULL DEFAULT true,
    "notifyDirect" BOOLEAN NOT NULL DEFAULT true,
    "notifyMentions" BOOLEAN NOT NULL DEFAULT true,
    "notifyThreads" BOOLEAN NOT NULL DEFAULT true,
    "notifyCalls" BOOLEAN NOT NULL DEFAULT true,
    "sound" BOOLEAN NOT NULL DEFAULT true,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ChatProfile_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "PushSubscription" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "p256dh" TEXT NOT NULL,
    "auth" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PushSubscription_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotificationDelivery" (
    "id" TEXT NOT NULL,
    "notificationId" TEXT NOT NULL,
    "channel" TEXT NOT NULL DEFAULT 'push',
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastError" TEXT,
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotificationDelivery_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ChatConversation_organizationId_kind_archivedAt_idx" ON "ChatConversation"("organizationId", "kind", "archivedAt");

-- CreateIndex
CREATE INDEX "ChatConversation_spaceId_idx" ON "ChatConversation"("spaceId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatConversation_organizationId_nameKey_key" ON "ChatConversation"("organizationId", "nameKey");

-- CreateIndex
CREATE UNIQUE INDEX "ChatConversation_organizationId_directKey_key" ON "ChatConversation"("organizationId", "directKey");

-- CreateIndex
CREATE INDEX "ChatMember_userId_idx" ON "ChatMember"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMember_conversationId_userId_key" ON "ChatMember"("conversationId", "userId");

-- CreateIndex
CREATE INDEX "ChatMessage_conversationId_revision_idx" ON "ChatMessage"("conversationId", "revision");

-- CreateIndex
CREATE INDEX "ChatMessage_threadRootId_seq_idx" ON "ChatMessage"("threadRootId", "seq");

-- CreateIndex
CREATE INDEX "ChatMessage_conversationId_pinnedAt_idx" ON "ChatMessage"("conversationId", "pinnedAt");

-- CreateIndex
CREATE INDEX "ChatMessage_conversationId_createdAt_idx" ON "ChatMessage"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_conversationId_seq_key" ON "ChatMessage"("conversationId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMessage_conversationId_senderId_clientId_key" ON "ChatMessage"("conversationId", "senderId", "clientId");

-- CreateIndex
CREATE INDEX "ChatMessageVersion_messageId_createdAt_idx" ON "ChatMessageVersion"("messageId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatReaction_messageId_userId_emoji_key" ON "ChatReaction"("messageId", "userId", "emoji");

-- CreateIndex
CREATE INDEX "ChatMention_userId_conversationId_idx" ON "ChatMention"("userId", "conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatMention_messageId_userId_key" ON "ChatMention"("messageId", "userId");

-- CreateIndex
CREATE INDEX "ChatSaved_userId_createdAt_idx" ON "ChatSaved"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ChatSaved_messageId_userId_key" ON "ChatSaved"("messageId", "userId");

-- CreateIndex
CREATE INDEX "ChatThreadFollow_userId_following_idx" ON "ChatThreadFollow"("userId", "following");

-- CreateIndex
CREATE UNIQUE INDEX "ChatThreadFollow_rootId_userId_key" ON "ChatThreadFollow"("rootId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatFile_storageKey_key" ON "ChatFile"("storageKey");

-- CreateIndex
CREATE INDEX "ChatFile_conversationId_status_createdAt_idx" ON "ChatFile"("conversationId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ChatFile_messageId_idx" ON "ChatFile"("messageId");

-- CreateIndex
CREATE INDEX "ChatFile_status_createdAt_idx" ON "ChatFile"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ChatSpace_organizationId_archivedAt_idx" ON "ChatSpace"("organizationId", "archivedAt");

-- CreateIndex
CREATE INDEX "ChatGuest_userId_idx" ON "ChatGuest"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatGuest_organizationId_userId_key" ON "ChatGuest"("organizationId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatInvite_tokenHash_key" ON "ChatInvite"("tokenHash");

-- CreateIndex
CREATE INDEX "ChatInvite_organizationId_createdAt_idx" ON "ChatInvite"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatInvite_conversationId_idx" ON "ChatInvite"("conversationId");

-- CreateIndex
CREATE INDEX "ChatInvite_email_idx" ON "ChatInvite"("email");

-- CreateIndex
CREATE UNIQUE INDEX "ChatCall_providerRoomId_key" ON "ChatCall"("providerRoomId");

-- CreateIndex
CREATE UNIQUE INDEX "ChatCall_activeKey_key" ON "ChatCall"("activeKey");

-- CreateIndex
CREATE INDEX "ChatCall_conversationId_createdAt_idx" ON "ChatCall"("conversationId", "createdAt");

-- CreateIndex
CREATE INDEX "ChatCall_status_createdAt_idx" ON "ChatCall"("status", "createdAt");

-- CreateIndex
CREATE INDEX "ChatCallParticipant_userId_status_idx" ON "ChatCallParticipant"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ChatCallParticipant_callId_userId_key" ON "ChatCallParticipant"("callId", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "PushSubscription_endpoint_key" ON "PushSubscription"("endpoint");

-- CreateIndex
CREATE INDEX "PushSubscription_userId_idx" ON "PushSubscription"("userId");

-- CreateIndex
CREATE INDEX "NotificationDelivery_status_nextAttemptAt_idx" ON "NotificationDelivery"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "NotificationDelivery_notificationId_idx" ON "NotificationDelivery"("notificationId");

-- CreateIndex
CREATE INDEX "Notification_sourceId_idx" ON "Notification"("sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "Notification_userId_dedupeKey_key" ON "Notification"("userId", "dedupeKey");

-- CreateIndex
CREATE INDEX "MeetingRecord_chatConversationId_idx" ON "MeetingRecord"("chatConversationId");

-- AddForeignKey
ALTER TABLE "MeetingRecord" ADD CONSTRAINT "MeetingRecord_chatConversationId_fkey" FOREIGN KEY ("chatConversationId") REFERENCES "ChatConversation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatConversation" ADD CONSTRAINT "ChatConversation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatConversation" ADD CONSTRAINT "ChatConversation_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "ChatSpace"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_threadRootId_fkey" FOREIGN KEY ("threadRootId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_replyToId_fkey" FOREIGN KEY ("replyToId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessageVersion" ADD CONSTRAINT "ChatMessageVersion_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatReaction" ADD CONSTRAINT "ChatReaction_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMention" ADD CONSTRAINT "ChatMention_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatSaved" ADD CONSTRAINT "ChatSaved_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatThreadFollow" ADD CONSTRAINT "ChatThreadFollow_rootId_fkey" FOREIGN KEY ("rootId") REFERENCES "ChatMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatFile" ADD CONSTRAINT "ChatFile_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatFile" ADD CONSTRAINT "ChatFile_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "ChatMessage"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatPolicy" ADD CONSTRAINT "ChatPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatSpace" ADD CONSTRAINT "ChatSpace_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatGuest" ADD CONSTRAINT "ChatGuest_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatGuest" ADD CONSTRAINT "ChatGuest_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatInvite" ADD CONSTRAINT "ChatInvite_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatInvite" ADD CONSTRAINT "ChatInvite_spaceId_fkey" FOREIGN KEY ("spaceId") REFERENCES "ChatSpace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatCall" ADD CONSTRAINT "ChatCall_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "ChatConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatCallParticipant" ADD CONSTRAINT "ChatCallParticipant_callId_fkey" FOREIGN KEY ("callId") REFERENCES "ChatCall"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatCallParticipant" ADD CONSTRAINT "ChatCallParticipant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatProfile" ADD CONSTRAINT "ChatProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotificationDelivery" ADD CONSTRAINT "NotificationDelivery_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ─────────────────────────────────────────────────────────────────────────────
-- Guards. Written without schema names on purpose: the test suites load this
-- part into their own throwaway schema (tests/unit/communicate-fixtures.ts).
-- GUARDS START
-- ─────────────────────────────────────────────────────────────────────────────

-- Search by any part of a word, as in the Inbox.
CREATE INDEX "ChatMessage_body_trgm_idx" ON "ChatMessage" USING gin ("body" extensions.gin_trgm_ops);
CREATE INDEX "ChatFile_fileName_trgm_idx" ON "ChatFile" USING gin ("fileName" extensions.gin_trgm_ops);

ALTER TABLE "ChatConversation" ADD CONSTRAINT "ChatConversation_kind_check" CHECK ("kind" IN ('direct', 'group', 'channel'));
ALTER TABLE "ChatConversation" ADD CONSTRAINT "ChatConversation_visibility_check"
  CHECK ("visibility" IN ('public', 'restricted', 'private') AND ("kind" = 'channel' OR "visibility" = 'private'));
ALTER TABLE "ChatConversation" ADD CONSTRAINT "ChatConversation_direct_check" CHECK (("kind" = 'direct') = ("directKey" IS NOT NULL));
ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_role_check" CHECK ("role" IN ('admin', 'member') AND "kind" IN ('member', 'guest'));
-- A guest never runs a conversation.
ALTER TABLE "ChatMember" ADD CONSTRAINT "ChatMember_guest_role_check" CHECK ("kind" = 'member' OR "role" = 'member');
ALTER TABLE "ChatCall" ADD CONSTRAINT "ChatCall_running_check"
  CHECK (("activeKey" IS NOT NULL) = ("status" IN ('ringing', 'active')));
ALTER TABLE "ChatFile" ADD CONSTRAINT "ChatFile_status_check" CHECK ("status" IN ('pending', 'ready', 'rejected', 'removed'));

-- Somebody in a conversation belongs to its organization or is its guest now.
CREATE OR REPLACE FUNCTION chat_member_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
DECLARE org text;
BEGIN
  SELECT "organizationId" INTO org FROM "ChatConversation" WHERE "id" = NEW."conversationId";
  IF NEW."kind" = 'member' AND NOT EXISTS (
    SELECT 1 FROM "Membership" WHERE "organizationId" = org AND "userId" = NEW."userId"
  ) THEN
    RAISE EXCEPTION 'tenant_violation: conversation member is not in the organization' USING ERRCODE = '42501';
  END IF;
  IF NEW."kind" = 'guest' AND NOT EXISTS (
    SELECT 1 FROM "ChatGuest" WHERE "organizationId" = org AND "userId" = NEW."userId" AND "revokedAt" IS NULL
  ) THEN
    RAISE EXCEPTION 'tenant_violation: no guest access to this organization' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chat_member_guard BEFORE INSERT OR UPDATE OF "conversationId", "userId", "kind" ON "ChatMember"
  FOR EACH ROW EXECUTE FUNCTION chat_member_guard();

-- Leaving the organization, or losing guest access, ends every seat at once,
-- whichever code path did it.
CREATE OR REPLACE FUNCTION chat_membership_ended() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  DELETE FROM "ChatMember" m USING "ChatConversation" c
  WHERE c."id" = m."conversationId" AND c."organizationId" = OLD."organizationId" AND m."userId" = OLD."userId" AND m."kind" = 'member';
  RETURN OLD;
END;
$$;
CREATE TRIGGER chat_membership_ended AFTER DELETE ON "Membership" FOR EACH ROW EXECUTE FUNCTION chat_membership_ended();

-- Default channels hold everybody who joins, however they joined.
CREATE OR REPLACE FUNCTION chat_membership_started() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  INSERT INTO "ChatMember" ("id", "conversationId", "userId", "notify", "lastReadSeq", "deliveredSeq")
  SELECT gen_random_uuid()::text, c."id", NEW."userId", CASE WHEN c."category" = 'announcement' THEN 'all' ELSE 'mentions' END, c."lastSeq", c."lastSeq"
  FROM "ChatConversation" c
  WHERE c."organizationId" = NEW."organizationId" AND c."isDefault" AND c."kind" = 'channel' AND c."archivedAt" IS NULL
  ON CONFLICT ("conversationId", "userId") DO NOTHING;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chat_membership_started AFTER INSERT ON "Membership" FOR EACH ROW EXECUTE FUNCTION chat_membership_started();

CREATE OR REPLACE FUNCTION chat_guest_ended() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  IF TG_OP = 'DELETE' OR (NEW."revokedAt" IS NOT NULL AND OLD."revokedAt" IS NULL) THEN
    DELETE FROM "ChatMember" m USING "ChatConversation" c
    WHERE c."id" = m."conversationId" AND c."organizationId" = OLD."organizationId" AND m."userId" = OLD."userId" AND m."kind" = 'guest';
  END IF;
  RETURN NULL;
END;
$$;
CREATE TRIGGER chat_guest_ended AFTER DELETE OR UPDATE OF "revokedAt" ON "ChatGuest" FOR EACH ROW EXECUTE FUNCTION chat_guest_ended();

-- A message, its thread, its quote and its files are in one conversation.
CREATE OR REPLACE FUNCTION chat_message_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW."threadRootId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ChatMessage" r WHERE r."id" = NEW."threadRootId" AND r."conversationId" = NEW."conversationId" AND r."threadRootId" IS NULL
  ) THEN
    RAISE EXCEPTION 'tenant_violation: thread belongs to another conversation' USING ERRCODE = '42501';
  END IF;
  IF NEW."replyToId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ChatMessage" r WHERE r."id" = NEW."replyToId" AND r."conversationId" = NEW."conversationId"
  ) THEN
    RAISE EXCEPTION 'tenant_violation: quoted message belongs to another conversation' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chat_message_guard BEFORE INSERT OR UPDATE OF "conversationId", "threadRootId", "replyToId" ON "ChatMessage"
  FOR EACH ROW EXECUTE FUNCTION chat_message_guard();

CREATE OR REPLACE FUNCTION chat_file_guard() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path FROM CURRENT AS $$
BEGIN
  IF NEW."messageId" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ChatMessage" m WHERE m."id" = NEW."messageId" AND m."conversationId" = NEW."conversationId"
  ) THEN
    RAISE EXCEPTION 'tenant_violation: file and message are in different conversations' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER chat_file_guard BEFORE INSERT OR UPDATE OF "conversationId", "messageId" ON "ChatFile"
  FOR EACH ROW EXECUTE FUNCTION chat_file_guard();

REVOKE EXECUTE ON FUNCTION chat_member_guard(), chat_membership_ended(), chat_membership_started(), chat_guest_ended(), chat_message_guard(), chat_file_guard() FROM PUBLIC;

-- GUARDS END

-- Browser roles get nothing: all access goes through the server.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ChatConversation','ChatMember','ChatMessage','ChatMessageVersion','ChatReaction','ChatMention','ChatSaved',
    'ChatThreadFollow','ChatFile','ChatPolicy','ChatSpace','ChatGuest','ChatInvite','ChatCall','ChatCallParticipant','ChatProfile',
    'PushSubscription','NotificationDelivery'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon, authenticated', t);
  END LOOP;
END $$;
