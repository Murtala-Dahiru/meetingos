-- AlterTable
ALTER TABLE "MeetingType" ADD COLUMN     "guestCanCancel" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "guestCanReschedule" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "organizationId" TEXT,
ADD COLUMN     "waitingRoom" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "SchedulingPreference" ADD COLUMN     "bookingEmails" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "bookingUsePhoto" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "SlotHold" (
    "id" TEXT NOT NULL,
    "organizerUserId" TEXT NOT NULL,
    "meetingTypeId" TEXT NOT NULL,
    "holderHash" TEXT NOT NULL,
    "sourceHash" TEXT NOT NULL,
    "startUtc" TIMESTAMP(3) NOT NULL,
    "endUtc" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SlotHold_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BookingPolicy" (
    "organizationId" TEXT NOT NULL,
    "createLinks" TEXT NOT NULL DEFAULT 'admins',
    "minimumNoticeHours" INTEGER,
    "maximumAdvanceDays" INTEGER,
    "requireWaitingRoom" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BookingPolicy_pkey" PRIMARY KEY ("organizationId")
);

-- CreateIndex
CREATE UNIQUE INDEX "SlotHold_holderHash_key" ON "SlotHold"("holderHash");

-- CreateIndex
CREATE INDEX "SlotHold_organizerUserId_expiresAt_idx" ON "SlotHold"("organizerUserId", "expiresAt");

-- CreateIndex
CREATE INDEX "SlotHold_expiresAt_idx" ON "SlotHold"("expiresAt");

-- CreateIndex
CREATE INDEX "MeetingType_organizationId_idx" ON "MeetingType"("organizationId");

-- AddForeignKey
ALTER TABLE "MeetingType" ADD CONSTRAINT "MeetingType_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlotHold" ADD CONSTRAINT "SlotHold_organizerUserId_fkey" FOREIGN KEY ("organizerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SlotHold" ADD CONSTRAINT "SlotHold_meetingTypeId_fkey" FOREIGN KEY ("meetingTypeId") REFERENCES "MeetingType"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BookingPolicy" ADD CONSTRAINT "BookingPolicy_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Same rule as every other table: only the server reads and writes these.
ALTER TABLE "SlotHold" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "BookingPolicy" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "SlotHold", "BookingPolicy" FROM anon, authenticated;

ALTER TABLE "BookingPolicy" ADD CONSTRAINT "BookingPolicy_createLinks_check" CHECK ("createLinks" IN ('everyone', 'admins'));
ALTER TABLE "SlotHold" ADD CONSTRAINT "SlotHold_times_check" CHECK ("endUtc" > "startUtc");
