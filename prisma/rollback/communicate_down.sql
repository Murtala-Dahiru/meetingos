-- Undoes 20261223120000_communicate.
-- Deletes every conversation, message, call and file record of Communicate: back up before running.
-- Files themselves stay in the storage bucket and have to be removed there.
BEGIN;
DROP TRIGGER IF EXISTS chat_membership_ended ON "Membership";
DROP TRIGGER IF EXISTS chat_membership_started ON "Membership";
ALTER TABLE "MeetingRecord" DROP COLUMN IF EXISTS "chatConversationId";
DELETE FROM "Notification" WHERE "dedupeKey" IS NOT NULL;
DROP TABLE IF EXISTS "NotificationDelivery", "PushSubscription", "ChatProfile", "ChatCallParticipant", "ChatCall", "ChatInvite", "ChatGuest",
  "ChatPolicy", "ChatFile", "ChatThreadFollow", "ChatSaved", "ChatMention", "ChatReaction", "ChatMessageVersion", "ChatMessage", "ChatMember",
  "ChatConversation", "ChatSpace" CASCADE;
ALTER TABLE "Notification" DROP COLUMN IF EXISTS "dedupeKey", DROP COLUMN IF EXISTS "sourceId", DROP COLUMN IF EXISTS "sourceItemId";
DROP FUNCTION IF EXISTS chat_member_guard(), chat_membership_ended(), chat_membership_started(), chat_guest_ended(), chat_message_guard(), chat_file_guard();
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261223120000_communicate';
COMMIT;
