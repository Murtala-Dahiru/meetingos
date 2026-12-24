-- Phase 2: provider connections, leased sync, safe sending, scoped AI cache.
-- Additive only: no existing column or row is removed or rewritten, apart from
-- filling the new "priorityScore" column from existing signals.

-- AlterTable
ALTER TABLE "ConnectedAccount" ADD COLUMN     "nextSyncAt" TIMESTAMP(3),
ADD COLUMN     "syncFailures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "syncLeaseToken" TEXT,
ADD COLUMN     "syncLeaseUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "ProviderConnection" ADD COLUMN     "watchExpiresAt" TIMESTAMP(3),
ADD COLUMN     "watchId" TEXT,
ADD COLUMN     "watchSecretCipher" TEXT;

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "priorityScore" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "Attachment" ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "Draft" ADD COLUMN     "sendStartedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "AISummary" ADD COLUMN     "userId" TEXT;

-- CreateTable
CREATE TABLE "OAuthState" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "stateHash" TEXT NOT NULL,
    "codeVerifierCipher" TEXT NOT NULL,
    "reconnectAccountId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),

    CONSTRAINT "OAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProviderEvent" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "connectedAccountId" TEXT,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "ProviderEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OAuthState_stateHash_key" ON "OAuthState"("stateHash");

-- CreateIndex
CREATE INDEX "OAuthState_userId_provider_idx" ON "OAuthState"("userId", "provider");

-- CreateIndex
CREATE INDEX "OAuthState_expiresAt_idx" ON "OAuthState"("expiresAt");

-- CreateIndex
CREATE INDEX "ProviderEvent_receivedAt_idx" ON "ProviderEvent"("receivedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProviderEvent_provider_dedupeKey_key" ON "ProviderEvent"("provider", "dedupeKey");

-- CreateIndex
CREATE INDEX "Conversation_userId_priorityScore_idx" ON "Conversation"("userId", "priorityScore");

-- CreateIndex
CREATE INDEX "AISummary_userId_kind_createdAt_idx" ON "AISummary"("userId", "kind", "createdAt");

-- AddForeignKey
ALTER TABLE "OAuthState" ADD CONSTRAINT "OAuthState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AISummary" ADD CONSTRAINT "AISummary_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Keep the lockdown baseline for new tables: RLS on, no policy, no API access.
ALTER TABLE "OAuthState" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ProviderEvent" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "OAuthState", "ProviderEvent" FROM anon, authenticated;

-- Priority view is now filtered in the database.
UPDATE "Conversation" c
SET "priorityScore" = s.total
FROM (SELECT "conversationId", SUM(weight)::int AS total FROM "PrioritySignal" GROUP BY 1) s
WHERE s."conversationId" = c.id;

-- Substring search over subjects, senders, bodies and participants.
-- (Expression/opclass indexes are not representable in schema.prisma.)
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE INDEX "Message_bodyPlain_trgm_idx" ON "Message" USING gin ("bodyPlain" extensions.gin_trgm_ops);
CREATE INDEX "Conversation_subject_trgm_idx" ON "Conversation" USING gin ("subject" extensions.gin_trgm_ops);
CREATE INDEX "MessageParticipant_email_trgm_idx" ON "MessageParticipant" USING gin ("emailAddress" extensions.gin_trgm_ops);
CREATE INDEX "MessageParticipant_name_trgm_idx" ON "MessageParticipant" USING gin ("name" extensions.gin_trgm_ops);
