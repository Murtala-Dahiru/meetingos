-- Browser guests: secret meeting links and what they allow.
-- Only new tables: nothing that exists is changed.
CREATE TABLE "MeetingGuestAccess" (
    "meetingRecordId" TEXT NOT NULL,
    "invitedOnly" BOOLEAN NOT NULL DEFAULT false,
    "idLinkOpen" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MeetingGuestAccess_pkey" PRIMARY KEY ("meetingRecordId")
);
CREATE TABLE "MeetingLink" (
    "id" TEXT NOT NULL,
    "meetingRecordId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "email" TEXT,
    "createdByUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),

    CONSTRAINT "MeetingLink_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "MeetingGuestGrant" (
    "id" TEXT NOT NULL,
    "meetingRecordId" TEXT NOT NULL,
    "linkId" TEXT,
    "guestKey" TEXT,
    "userId" TEXT,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MeetingGuestGrant_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MeetingLink_tokenHash_key" ON "MeetingLink"("tokenHash");
CREATE INDEX "MeetingLink_meetingRecordId_revokedAt_idx" ON "MeetingLink"("meetingRecordId", "revokedAt");
CREATE UNIQUE INDEX "MeetingGuestGrant_meetingRecordId_guestKey_key" ON "MeetingGuestGrant"("meetingRecordId", "guestKey");
CREATE UNIQUE INDEX "MeetingGuestGrant_meetingRecordId_userId_key" ON "MeetingGuestGrant"("meetingRecordId", "userId");
CREATE INDEX "MeetingGuestGrant_linkId_idx" ON "MeetingGuestGrant"("linkId");
ALTER TABLE "MeetingGuestAccess" ADD CONSTRAINT "MeetingGuestAccess_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MeetingLink" ADD CONSTRAINT "MeetingLink_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MeetingGuestGrant" ADD CONSTRAINT "MeetingGuestGrant_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MeetingGuestGrant" ADD CONSTRAINT "MeetingGuestGrant_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "MeetingLink"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Invitations already sent contain the record's id. They keep working.
INSERT INTO "MeetingGuestAccess" ("meetingRecordId", "idLinkOpen", "updatedAt")
SELECT "id", true, CURRENT_TIMESTAMP FROM "MeetingRecord" WHERE "status" = 'scheduled';

-- Browser roles get nothing: all access goes through the server.
ALTER TABLE "MeetingGuestAccess" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MeetingLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "MeetingGuestGrant" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "MeetingGuestAccess", "MeetingLink", "MeetingGuestGrant" FROM anon, authenticated;
