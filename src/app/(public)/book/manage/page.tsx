import type { Metadata } from "next";
import { ManageBooking } from "@/components/booking/manage-booking";
import { LinkProblem, PublicShell } from "@/components/booking/public-shell";
import { isOpen } from "@/lib/server/booking/links";
import { linkPending } from "@/lib/server/booking/messages";
import { getBookingByToken, guestIcsPath, guestJoinUrlFor } from "@/lib/server/booking/service";
import { prisma } from "@/lib/server/db";

export const metadata: Metadata = {
  title: "Your booking",
  description: "Reschedule or cancel your booking.",
  robots: { index: false },
  // The address holds the guest's key to this booking.
  referrer: "no-referrer",
};

/** A guest's own booking, opened with the link from their confirmation. */
export default async function ManageBookingPage({ searchParams }: { searchParams: Promise<{ token?: string | string[] }> }) {
  const { token } = await searchParams;
  const context = typeof token === "string" && token.length >= 20 ? await getBookingByToken(token) : null;
  if (!context || typeof token !== "string") {
    return <LinkProblem title="This link doesn't work any more">It may have expired or been copied only in part. Contact your host if you need to change your booking.</LinkProblem>;
  }
  const { booking, meetingType, event, organizer } = context;
  const preference = await prisma.schedulingPreference.findUnique({ where: { userId: organizer.id }, select: { bookingSlug: true } });
  const cancelled = ["cancelled", "declined", "expired"].includes(booking.status) || event.status === "cancelled" || event.deletedAt !== null;
  return (
    <PublicShell>
      <ManageBooking
        token={token}
        booking={{
          name: meetingType.name,
          organizerName: organizer.name,
          cancelled,
          pending: booking.status === "pending" && !cancelled,
          ending: booking.status === "declined" || booking.status === "expired" ? "Not confirmed" : "Cancelled booking",
          bookAgainUrl: preference && isOpen(meetingType) ? `/book/${preference.bookingSlug}/${meetingType.slug}` : null,
          linkPending: !cancelled && booking.status === "confirmed" && linkPending(event),
          startUtc: event.startUtc.toISOString(),
          endUtc: event.endUtc.toISOString(),
          location: event.location,
          joinUrl: cancelled ? null : await guestJoinUrlFor(event),
          icsUrl: guestIcsPath(event.id),
          canReschedule: meetingType.guestCanReschedule,
          canCancel: meetingType.guestCanCancel,
          cancelNoticeMinutes: meetingType.cancelNoticeMinutes,
          rescheduleNoticeMinutes: meetingType.rescheduleNoticeMinutes,
        }}
      />
    </PublicShell>
  );
}
