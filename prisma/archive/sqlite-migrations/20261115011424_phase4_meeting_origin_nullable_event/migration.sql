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
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingRecord_calendarEventId_fkey" FOREIGN KEY ("calendarEventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_MeetingRecord" ("agendaJson", "calendarEventId", "createdAt", "id", "prepNotes", "purpose", "scheduledStartUtc", "source", "status", "title", "updatedAt", "userId") SELECT "agendaJson", "calendarEventId", "createdAt", "id", "prepNotes", "purpose", "scheduledStartUtc", "source", "status", "title", "updatedAt", "userId" FROM "MeetingRecord";
DROP TABLE "MeetingRecord";
ALTER TABLE "new_MeetingRecord" RENAME TO "MeetingRecord";
CREATE UNIQUE INDEX "MeetingRecord_calendarEventId_key" ON "MeetingRecord"("calendarEventId");
CREATE INDEX "MeetingRecord_userId_scheduledStartUtc_idx" ON "MeetingRecord"("userId", "scheduledStartUtc");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
