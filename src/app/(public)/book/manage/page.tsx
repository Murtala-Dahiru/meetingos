import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/server/db";
import { getBookingByToken } from "@/lib/server/booking/service";
import { formatInZone } from "@/lib/calendar/tz";
import { ManageBooking } from "@/components/booking/manage-booking";

export const metadata: Metadata = {
  title: "Manage your booking",
  description: "Reschedule or cancel with your booking link.",
};

/** Guest self-service: reschedule or cancel with the expiring manage token. */
export default async function ManageBookingPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const { token } = await searchParams;
  if (!token || token.length < 20) notFound();

  const context = await getBookingByToken(token);
  if (!context) notFound();

  const { booking, meetingType, event } = context;
  const preference = await prisma.schedulingPreference.findUnique({
    where: { userId: booking.organizerUserId },
    select: { bookingSlug: true },
  });

  return (
    <ManageBooking
      token={token}
      bookingSlug={preference?.bookingSlug ?? null}
      meetingTypeSlug={meetingType.slug}
      details={{
        meetingTypeName: meetingType.name,
        status: booking.status,
        startUtc: booking.eventStartUtc.toISOString(),
        durationMinutes: meetingType.durationMinutes,
        location: meetingType.location,
        eventTimeZone: event.timeZone,
        guestName: booking.guestName,
        cancelNoticeMinutes: meetingType.cancelNoticeMinutes,
        rescheduleNoticeMinutes: meetingType.rescheduleNoticeMinutes,
      }}
      initialWhen={formatInZone(booking.eventStartUtc, event.timeZone, {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })}
    />
  );
}
