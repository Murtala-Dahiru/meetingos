-- Indexes for foreign keys on tables that grow with use. Without them every
-- deleted parent row makes Postgres read the whole child table to find what
-- refers to it: disconnecting a mailbox, removing an account and the retention
-- job of Communicate all delete many parents at once.
-- Adds indexes only; no data changes. Undo with DROP INDEX on the same names.

CREATE INDEX "AiActionProposal_conversationId_idx" ON "AiActionProposal"("conversationId");
CREATE INDEX "ChatMessage_replyToId_idx" ON "ChatMessage"("replyToId");
CREATE INDEX "ChatMessage_senderId_idx" ON "ChatMessage"("senderId");
CREATE INDEX "Contact_mergedIntoId_idx" ON "Contact"("mergedIntoId");
CREATE INDEX "Draft_connectedAccountId_idx" ON "Draft"("connectedAccountId");
CREATE INDEX "Draft_conversationId_idx" ON "Draft"("conversationId");
CREATE INDEX "EventParticipant_contactId_idx" ON "EventParticipant"("contactId");
CREATE INDEX "EventReminder_eventId_idx" ON "EventReminder"("eventId");
CREATE INDEX "FollowUp_contactId_idx" ON "FollowUp"("contactId");
CREATE INDEX "FollowUp_conversationId_idx" ON "FollowUp"("conversationId");
CREATE INDEX "InboxState_conversationId_idx" ON "InboxState"("conversationId");
CREATE INDEX "MeetingChatMessage_participantId_idx" ON "MeetingChatMessage"("participantId");
CREATE INDEX "MeetingRecord_seriesId_idx" ON "MeetingRecord"("seriesId");
CREATE INDEX "MeetingTranscript_participantId_idx" ON "MeetingTranscript"("participantId");
