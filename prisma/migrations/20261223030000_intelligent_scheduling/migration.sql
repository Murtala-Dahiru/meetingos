-- AlterTable
ALTER TABLE "MeetingType" ADD COLUMN     "accessCodeCipher" TEXT,
ADD COLUMN     "archivedAt" TIMESTAMP(3),
ADD COLUMN     "bufferAfterMinutes" INTEGER,
ADD COLUMN     "bufferBeforeMinutes" INTEGER,
ADD COLUMN     "dailyBookingLimit" INTEGER,
ADD COLUMN     "expiresAt" TIMESTAMP(3),
ADD COLUMN     "followUpMessage" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "guestReminders" TEXT NOT NULL DEFAULT '1440',
ADD COLUMN     "maximumAdvanceDays" INTEGER,
ADD COLUMN     "minimumNoticeHours" INTEGER,
ADD COLUMN     "requiresApproval" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT 'public',
ADD COLUMN     "weeklyBookingLimit" INTEGER;

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "cancelReason" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "cancelledBy" TEXT,
ADD COLUMN     "idempotencyKey" TEXT,
ADD COLUMN     "linkOwed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "manageSeed" TEXT;

-- CreateTable
CREATE TABLE "ConferencingConnection" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'connected',
    "accessTokenCipher" TEXT,
    "refreshTokenCipher" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "grantedScopes" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConferencingConnection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "EventConference" (
    "id" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerMeetingId" TEXT,
    "joinUrl" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "syncedKey" TEXT NOT NULL DEFAULT '',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EventConference_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookingMessage" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL,
    "leaseUntil" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BookingMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RateLimitBucket" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "resetAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RateLimitBucket_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "ConferencingConnection_provider_externalAccountId_idx" ON "ConferencingConnection"("provider", "externalAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "ConferencingConnection_userId_provider_key" ON "ConferencingConnection"("userId", "provider");

-- CreateIndex
CREATE UNIQUE INDEX "EventConference_eventId_key" ON "EventConference"("eventId");

-- CreateIndex
CREATE INDEX "EventConference_status_nextAttemptAt_idx" ON "EventConference"("status", "nextAttemptAt");

-- CreateIndex
CREATE INDEX "EventConference_provider_providerMeetingId_idx" ON "EventConference"("provider", "providerMeetingId");

-- CreateIndex
CREATE INDEX "BookingMessage_status_nextAttemptAt_idx" ON "BookingMessage"("status", "nextAttemptAt");

-- CreateIndex
CREATE UNIQUE INDEX "BookingMessage_bookingId_dedupeKey_key" ON "BookingMessage"("bookingId", "dedupeKey");

-- CreateIndex
CREATE INDEX "RateLimitBucket_resetAt_idx" ON "RateLimitBucket"("resetAt");

-- CreateIndex
CREATE INDEX "Booking_eventId_idx" ON "Booking"("eventId");

-- CreateIndex
CREATE INDEX "Booking_linkOwed_idx" ON "Booking"("linkOwed");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_organizerUserId_idempotencyKey_key" ON "Booking"("organizerUserId", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "ConferencingConnection" ADD CONSTRAINT "ConferencingConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EventConference" ADD CONSTRAINT "EventConference_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CalendarEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingMessage" ADD CONSTRAINT "BookingMessage_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "Booking"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Same rule as every other table: only the server reads and writes these.
ALTER TABLE "ConferencingConnection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "EventConference" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BookingMessage" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "RateLimitBucket" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "ConferencingConnection", "EventConference", "BookingMessage", "RateLimitBucket" FROM anon, authenticated;

ALTER TABLE "Booking" ADD CONSTRAINT "Booking_status_check"
  CHECK ("status" IN ('pending', 'confirmed', 'declined', 'expired', 'cancelled', 'rescheduled', 'no-show'));
ALTER TABLE "MeetingType" ADD CONSTRAINT "MeetingType_visibility_check"
  CHECK ("visibility" IN ('public', 'unlisted', 'restricted'));
