-- Files added to messages, and labels of connected mailboxes.
-- Only adds: a new table and columns with defaults. Nothing that exists is changed.

ALTER TABLE "ConnectedAccount" ADD COLUMN "labelsJson" TEXT NOT NULL DEFAULT '[]';

ALTER TABLE "Conversation" ADD COLUMN "labels" TEXT[] DEFAULT ARRAY[]::TEXT[];

CREATE TABLE "DraftFile" (
    "id" TEXT NOT NULL,
    "draftId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "storageKey" TEXT NOT NULL,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DraftFile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DraftFile_storageKey_key" ON "DraftFile"("storageKey");

CREATE INDEX "DraftFile_draftId_idx" ON "DraftFile"("draftId");

ALTER TABLE "DraftFile" ADD CONSTRAINT "DraftFile_draftId_fkey" FOREIGN KEY ("draftId") REFERENCES "Draft"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Browser roles get nothing: all access goes through the server.
ALTER TABLE "DraftFile" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "DraftFile" FROM anon, authenticated;
