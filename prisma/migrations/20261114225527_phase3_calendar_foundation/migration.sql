-- CreateTable
CREATE TABLE "CalendarAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "externalAccountId" TEXT NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'connected',
    "colorToken" TEXT NOT NULL DEFAULT 'brand',
    "accessTokenCipher" TEXT,
    "refreshTokenCipher" TEXT,
    "tokenExpiresAt" DATETIME,
    "grantedScopes" TEXT NOT NULL DEFAULT '',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "lastSyncAt" DATETIME,
    "lastSyncError" TEXT,
    "isDevelopment" BOOLEAN NOT NULL DEFAULT false,
    CONSTRAINT "CalendarAccount_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Calendar" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "calendarAccountId" TEXT NOT NULL,
    "externalCalendarId" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "colorToken" TEXT NOT NULL DEFAULT 'brand',
    "isPrimary" BOOLEAN NOT NULL DEFAULT false,
    "isHidden" BOOLEAN NOT NULL DEFAULT false,
    "isWritable" BOOLEAN NOT NULL DEFAULT true,
    "syncToken" TEXT,
    "syncTokenUpdatedAt" DATETIME,
    "lastSyncedAt" DATETIME,
    "lastSyncError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Calendar_calendarAccountId_fkey" FOREIGN KEY ("calendarAccountId") REFERENCES "CalendarAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CalendarEvent" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "calendarId" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'meetingos',
    "providerEventId" TEXT,
    "seriesParentId" TEXT,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "location" TEXT NOT NULL DEFAULT '',
    "meetingKind" TEXT NOT NULL DEFAULT 'other',
    "videoProvider" TEXT NOT NULL DEFAULT 'none',
    "videoUrl" TEXT,
    "startUtc" DATETIME NOT NULL,
    "endUtc" DATETIME NOT NULL,
    "isAllDay" BOOLEAN NOT NULL DEFAULT false,
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "showAs" TEXT NOT NULL DEFAULT 'busy',
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "visibility" TEXT NOT NULL DEFAULT 'default',
    "recurrenceFreq" TEXT,
    "recurrenceInterval" INTEGER NOT NULL DEFAULT 1,
    "recurrenceByDay" TEXT,
    "recurrenceCount" INTEGER,
    "recurrenceUntil" TEXT,
    "source" TEXT NOT NULL DEFAULT 'user',
    "conversationId" TEXT,
    "deletedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CalendarEvent_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "CalendarEvent_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "Calendar" ("id") ON DELETE SET NULL ON UPDATE SET NULL,
    CONSTRAINT "CalendarEvent_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE SET NULL ON UPDATE SET NULL
);

-- CreateTable
CREATE TABLE "EventException" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "seriesEventId" TEXT NOT NULL,
    "occurrenceStartUtc" DATETIME NOT NULL,
    "kind" TEXT NOT NULL,
    "patchJson" TEXT NOT NULL DEFAULT '{}',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "EventException_seriesEventId_fkey" FOREIGN KEY ("seriesEventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "EventParticipant" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "emailAddress" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'required',
    "rsvp" TEXT NOT NULL DEFAULT 'pending',
    "rsvpSource" TEXT NOT NULL DEFAULT 'unknown',
    "rsvpAt" DATETIME,
    "contactId" TEXT,
    CONSTRAINT "EventParticipant_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EventParticipant_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "Contact" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingType" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "durationMinutes" INTEGER NOT NULL,
    "location" TEXT NOT NULL DEFAULT '',
    "videoProvider" TEXT NOT NULL DEFAULT 'none',
    "colorToken" TEXT NOT NULL DEFAULT 'brand',
    "availabilityProfileId" TEXT,
    "questionsJson" TEXT NOT NULL DEFAULT '[]',
    "confirmationMessage" TEXT NOT NULL DEFAULT '',
    "cancelNoticeMinutes" INTEGER NOT NULL DEFAULT 60,
    "rescheduleNoticeMinutes" INTEGER NOT NULL DEFAULT 120,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingType_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingType_availabilityProfileId_fkey" FOREIGN KEY ("availabilityProfileId") REFERENCES "AvailabilityProfile" ("id") ON DELETE SET NULL ON UPDATE SET NULL
);

-- CreateTable
CREATE TABLE "AvailabilityProfile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "timeZone" TEXT,
    "bufferBeforeMinutes" INTEGER NOT NULL DEFAULT 0,
    "bufferAfterMinutes" INTEGER NOT NULL DEFAULT 0,
    "minimumNoticeHours" INTEGER NOT NULL DEFAULT 2,
    "maximumAdvanceDays" INTEGER NOT NULL DEFAULT 30,
    "dailyBookingLimit" INTEGER,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "AvailabilityProfile_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AvailabilityRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "profileId" TEXT NOT NULL,
    "weekday" INTEGER NOT NULL,
    "startMinute" INTEGER NOT NULL,
    "endMinute" INTEGER NOT NULL,
    CONSTRAINT "AvailabilityRule_profileId_fkey" FOREIGN KEY ("profileId") REFERENCES "AvailabilityProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AvailabilityException" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "startUtc" DATETIME NOT NULL,
    "endUtc" DATETIME NOT NULL,
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AvailabilityException_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Booking" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "orgId" TEXT NOT NULL,
    "organizerUserId" TEXT NOT NULL,
    "meetingTypeId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "eventStartUtc" DATETIME NOT NULL,
    "guestName" TEXT NOT NULL,
    "guestEmail" TEXT NOT NULL,
    "guestTimeZone" TEXT NOT NULL,
    "responsesJson" TEXT NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'confirmed',
    "manageTokenHash" TEXT NOT NULL,
    "tokenExpiresAt" DATETIME NOT NULL,
    "previousBookingId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Booking_organizerUserId_fkey" FOREIGN KEY ("organizerUserId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Booking_meetingTypeId_fkey" FOREIGN KEY ("meetingTypeId") REFERENCES "MeetingType" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Booking_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Booking_previousBookingId_fkey" FOREIGN KEY ("previousBookingId") REFERENCES "Booking" ("id") ON DELETE SET NULL ON UPDATE SET NULL
);

-- CreateTable
CREATE TABLE "EventReminder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "eventId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "minutesBefore" INTEGER,
    "dueAt" DATETIME NOT NULL,
    "deliveredAt" DATETIME,
    "readAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EventReminder_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "EventReminder_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "SchedulingPreference" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "timeZone" TEXT NOT NULL DEFAULT 'UTC',
    "weekStartsOn" TEXT NOT NULL DEFAULT 'monday',
    "defaultView" TEXT NOT NULL DEFAULT 'week',
    "bookingSlug" TEXT NOT NULL,
    "bookingTitle" TEXT NOT NULL DEFAULT '',
    "bookingHeading" TEXT NOT NULL DEFAULT 'Book time with me',
    "bookingBio" TEXT NOT NULL DEFAULT '',
    "bookingAvatarUrl" TEXT,
    "showOrganization" BOOLEAN NOT NULL DEFAULT true,
    "defaultMeetingTypeId" TEXT,
    "defaultAvailabilityProfileId" TEXT,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SchedulingPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CalendarProviderMapping" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "eventId" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "providerEventId" TEXT,
    "calendarId" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lastAttemptedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "CalendarProviderMapping_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CalendarSyncState" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "calendarId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'idle',
    "kind" TEXT NOT NULL DEFAULT 'incremental',
    "lastRunAt" DATETIME,
    "lastError" TEXT,
    "fetched" INTEGER NOT NULL DEFAULT 0,
    "upserted" INTEGER NOT NULL DEFAULT 0,
    "removed" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CalendarSyncState_calendarId_fkey" FOREIGN KEY ("calendarId") REFERENCES "Calendar" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "MeetingRecord" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "calendarEventId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "purpose" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT 'scheduled',
    "scheduledStartUtc" DATETIME,
    "agendaJson" TEXT NOT NULL DEFAULT '[]',
    "prepNotes" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'calendar',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "MeetingRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "MeetingRecord_calendarEventId_fkey" FOREIGN KEY ("calendarEventId") REFERENCES "CalendarEvent" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Draft" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "connectedAccountId" TEXT NOT NULL,
    "conversationId" TEXT,
    "replyToMessageId" TEXT,
    "composeKind" TEXT NOT NULL DEFAULT 'to',
    "toAddresses" TEXT NOT NULL DEFAULT '[]',
    "ccAddresses" TEXT NOT NULL DEFAULT '[]',
    "bccAddresses" TEXT NOT NULL DEFAULT '[]',
    "subject" TEXT NOT NULL DEFAULT '',
    "bodyPlain" TEXT NOT NULL DEFAULT '',
    "state" TEXT NOT NULL DEFAULT 'draft',
    "scheduledAt" DATETIME,
    "sentAt" DATETIME,
    "sentMessageId" TEXT,
    "sendKey" TEXT,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Draft_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Draft_connectedAccountId_fkey" FOREIGN KEY ("connectedAccountId") REFERENCES "ConnectedAccount" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Draft_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE SET NULL ON UPDATE SET NULL
);
INSERT INTO "new_Draft" ("bccAddresses", "bodyPlain", "ccAddresses", "composeKind", "connectedAccountId", "conversationId", "createdAt", "errorMessage", "id", "replyToMessageId", "scheduledAt", "sendKey", "sentAt", "sentMessageId", "state", "subject", "toAddresses", "updatedAt", "userId") SELECT "bccAddresses", "bodyPlain", "ccAddresses", "composeKind", "connectedAccountId", "conversationId", "createdAt", "errorMessage", "id", "replyToMessageId", "scheduledAt", "sendKey", "sentAt", "sentMessageId", "state", "subject", "toAddresses", "updatedAt", "userId" FROM "Draft";
DROP TABLE "Draft";
ALTER TABLE "new_Draft" RENAME TO "Draft";
CREATE UNIQUE INDEX "Draft_sendKey_key" ON "Draft"("sendKey");
CREATE INDEX "Draft_userId_state_updatedAt_idx" ON "Draft"("userId", "state", "updatedAt");
CREATE TABLE "new_FollowUp" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "conversationId" TEXT,
    "sourceMessageId" TEXT,
    "origin" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "dueAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'open',
    "snoozedUntil" DATETIME,
    "completedAt" DATETIME,
    "completionNotes" TEXT,
    "dedupeKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "FollowUp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FollowUp_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation" ("id") ON DELETE SET NULL ON UPDATE SET NULL
);
INSERT INTO "new_FollowUp" ("completedAt", "completionNotes", "conversationId", "createdAt", "dedupeKey", "detail", "dueAt", "id", "origin", "snoozedUntil", "sourceMessageId", "status", "title", "updatedAt", "userId") SELECT "completedAt", "completionNotes", "conversationId", "createdAt", "dedupeKey", "detail", "dueAt", "id", "origin", "snoozedUntil", "sourceMessageId", "status", "title", "updatedAt", "userId" FROM "FollowUp";
DROP TABLE "FollowUp";
ALTER TABLE "new_FollowUp" RENAME TO "FollowUp";
CREATE INDEX "FollowUp_userId_status_dueAt_idx" ON "FollowUp"("userId", "status", "dueAt");
CREATE INDEX "FollowUp_userId_origin_status_idx" ON "FollowUp"("userId", "origin", "status");
CREATE UNIQUE INDEX "FollowUp_userId_dedupeKey_key" ON "FollowUp"("userId", "dedupeKey");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "CalendarAccount_userId_idx" ON "CalendarAccount"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarAccount_userId_provider_externalAccountId_key" ON "CalendarAccount"("userId", "provider", "externalAccountId");

-- CreateIndex
CREATE INDEX "Calendar_calendarAccountId_idx" ON "Calendar"("calendarAccountId");

-- CreateIndex
CREATE UNIQUE INDEX "Calendar_calendarAccountId_externalCalendarId_key" ON "Calendar"("calendarAccountId", "externalCalendarId");

-- CreateIndex
CREATE INDEX "CalendarEvent_ownerUserId_startUtc_idx" ON "CalendarEvent"("ownerUserId", "startUtc");

-- CreateIndex
CREATE INDEX "CalendarEvent_ownerUserId_status_startUtc_idx" ON "CalendarEvent"("ownerUserId", "status", "startUtc");

-- CreateIndex
CREATE INDEX "CalendarEvent_calendarId_startUtc_idx" ON "CalendarEvent"("calendarId", "startUtc");

-- CreateIndex
CREATE INDEX "CalendarEvent_conversationId_idx" ON "CalendarEvent"("conversationId");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarEvent_calendarId_providerEventId_key" ON "CalendarEvent"("calendarId", "providerEventId");

-- CreateIndex
CREATE UNIQUE INDEX "EventException_seriesEventId_occurrenceStartUtc_key" ON "EventException"("seriesEventId", "occurrenceStartUtc");

-- CreateIndex
CREATE INDEX "EventParticipant_emailAddress_idx" ON "EventParticipant"("emailAddress");

-- CreateIndex
CREATE UNIQUE INDEX "EventParticipant_eventId_emailAddress_key" ON "EventParticipant"("eventId", "emailAddress");

-- CreateIndex
CREATE INDEX "MeetingType_userId_isActive_idx" ON "MeetingType"("userId", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingType_userId_slug_key" ON "MeetingType"("userId", "slug");

-- CreateIndex
CREATE INDEX "AvailabilityProfile_userId_idx" ON "AvailabilityProfile"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "AvailabilityRule_profileId_weekday_startMinute_key" ON "AvailabilityRule"("profileId", "weekday", "startMinute");

-- CreateIndex
CREATE INDEX "AvailabilityException_userId_startUtc_idx" ON "AvailabilityException"("userId", "startUtc");

-- CreateIndex
CREATE UNIQUE INDEX "Booking_manageTokenHash_key" ON "Booking"("manageTokenHash");

-- CreateIndex
CREATE INDEX "Booking_organizerUserId_eventStartUtc_idx" ON "Booking"("organizerUserId", "eventStartUtc");

-- CreateIndex
CREATE INDEX "Booking_meetingTypeId_status_idx" ON "Booking"("meetingTypeId", "status");

-- CreateIndex
CREATE INDEX "EventReminder_userId_dueAt_deliveredAt_idx" ON "EventReminder"("userId", "dueAt", "deliveredAt");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulingPreference_userId_key" ON "SchedulingPreference"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "SchedulingPreference_bookingSlug_key" ON "SchedulingPreference"("bookingSlug");

-- CreateIndex
CREATE INDEX "CalendarProviderMapping_eventId_provider_idx" ON "CalendarProviderMapping"("eventId", "provider");

-- CreateIndex
CREATE INDEX "CalendarProviderMapping_status_updatedAt_idx" ON "CalendarProviderMapping"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "CalendarSyncState_calendarId_key" ON "CalendarSyncState"("calendarId");

-- CreateIndex
CREATE UNIQUE INDEX "MeetingRecord_calendarEventId_key" ON "MeetingRecord"("calendarEventId");

-- CreateIndex
CREATE INDEX "MeetingRecord_userId_scheduledStartUtc_idx" ON "MeetingRecord"("userId", "scheduledStartUtc");
