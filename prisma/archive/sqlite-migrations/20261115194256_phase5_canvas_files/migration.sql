-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_MeetingCanvas" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "meetingRecordId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 0,
    "templateId" TEXT NOT NULL DEFAULT 'blank',
    "filesJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingCanvas_meetingRecordId_fkey" FOREIGN KEY ("meetingRecordId") REFERENCES "MeetingRecord" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_MeetingCanvas" ("createdAt", "id", "meetingRecordId", "templateId", "updatedAt", "version") SELECT "createdAt", "id", "meetingRecordId", "templateId", "updatedAt", "version" FROM "MeetingCanvas";
DROP TABLE "MeetingCanvas";
ALTER TABLE "new_MeetingCanvas" RENAME TO "MeetingCanvas";
CREATE UNIQUE INDEX "MeetingCanvas_meetingRecordId_key" ON "MeetingCanvas"("meetingRecordId");
CREATE INDEX "MeetingCanvas_meetingRecordId_idx" ON "MeetingCanvas"("meetingRecordId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
