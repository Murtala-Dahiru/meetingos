import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/server/db";
import { getPublicBookingProfile } from "@/lib/server/booking/service";
import { BookingFlow } from "@/components/booking/booking-flow";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const profile = await getPublicBookingProfile(slug);
  return {
    title: profile ? `${profile.heading} — MeetingOS` : "Booking page",
    description: profile?.bio || "Book a time — no account needed.",
  };
}

/**
 * Public booking page: /book/[slug]. Guests pick a meeting type, see real
 * availability, and confirm without creating an account.
 */
export default async function BookingPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const profile = await getPublicBookingProfile(slug);
  if (!profile) notFound();

  // The organizer's timezone display label for the footer.
  const preference = await prisma.schedulingPreference.findUnique({
    where: { bookingSlug: slug },
    select: { timeZone: true },
  });

  return (
    <BookingFlow
      profile={profile}
      organizerTimeZone={preference?.timeZone ?? profile.timeZone}
    />
  );
}
