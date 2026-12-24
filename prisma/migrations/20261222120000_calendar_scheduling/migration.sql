-- AlterTable
ALTER TABLE "CalendarAccount" ADD COLUMN     "syncLeaseUntil" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Calendar" ADD COLUMN     "fullSyncedAt" TIMESTAMP(3),
ADD COLUMN     "timeZone" TEXT,
ADD COLUMN     "watchExpiresAt" TIMESTAMP(3),
ADD COLUMN     "watchId" TEXT,
ADD COLUMN     "watchResourceId" TEXT,
ADD COLUMN     "watchSecretCipher" TEXT;

-- AlterTable
ALTER TABLE "CalendarEvent" ADD COLUMN     "icsSequence" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "providerEtag" TEXT,
ADD COLUMN     "providerSeriesId" TEXT;

-- AlterTable
ALTER TABLE "EventParticipant" ADD COLUMN     "inviteSentAt" TIMESTAMP(3),
ADD COLUMN     "inviteStatus" TEXT NOT NULL DEFAULT 'none';

-- AlterTable
ALTER TABLE "AvailabilityProfile" ADD COLUMN     "preferredEndMinute" INTEGER,
ADD COLUMN     "preferredStartMinute" INTEGER,
ADD COLUMN     "slotStepMinutes" INTEGER NOT NULL DEFAULT 15;

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "guestEmailStatus" TEXT NOT NULL DEFAULT 'none';

-- AlterTable
ALTER TABLE "SchedulingPreference" ADD COLUMN     "defaultCalendarId" TEXT,
ADD COLUMN     "defaultDurationMinutes" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "defaultReminders" TEXT NOT NULL DEFAULT '20',
ADD COLUMN     "quietEndMinute" INTEGER NOT NULL DEFAULT 420,
ADD COLUMN     "quietHoursEnabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "quietStartMinute" INTEGER NOT NULL DEFAULT 1320,
ADD COLUMN     "shareFreeBusy" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "timeZoneSetAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "Calendar_watchId_idx" ON "Calendar"("watchId");

-- CreateIndex
CREATE INDEX "CalendarEvent_calendarId_providerSeriesId_idx" ON "CalendarEvent"("calendarId", "providerSeriesId");

