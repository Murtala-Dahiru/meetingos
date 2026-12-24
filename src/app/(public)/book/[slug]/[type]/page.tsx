import type { Metadata } from "next";
import { cache } from "react";
import { BookingFlow } from "@/components/booking/booking-flow";
import { LinkProblem, PublicShell } from "@/components/booking/public-shell";
import { getPublicBookingProfile } from "@/lib/server/booking/service";

const loadProfile = cache(getPublicBookingProfile);
type Params = Promise<{ slug: string; type: string }>;

async function load(params: Params) {
  const { slug, type } = await params;
  const profile = await loadProfile(slug, type);
  const meetingType = profile?.meetingTypes.find((item) => item.slug === type);
  return profile && meetingType ? { ...profile, meetingTypes: [meetingType] } : null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const profile = await load(params);
  if (!profile) return { title: "Booking link not available", robots: { index: false } };
  const type = profile.meetingTypes[0]!;
  // Opening a link that isn't listed is fine; finding it by search is not.
  return { title: `${type.name} with ${profile.name}`, description: type.description || `Choose a time to meet with ${profile.name}.`, robots: { index: false } };
}

/** One booking link. `?embed=1` leaves out the frame, for use in other sites. */
export default async function BookingLinkPage({ params, searchParams }: { params: Params; searchParams: Promise<{ embed?: string | string[] }> }) {
  const [profile, { embed }] = await Promise.all([load(params), searchParams]);
  const embedded = embed === "1";
  if (!profile) {
    // The same words for links that never existed, are paused or have expired.
    return <LinkProblem title="This link isn't taking bookings">It may have changed or been switched off. Ask your host for their current booking link.</LinkProblem>;
  }
  return (
    <PublicShell wide embedded={embedded}>
      <BookingFlow profile={profile} initialType={profile.meetingTypes[0]!.slug} embedded={embedded} />
    </PublicShell>
  );
}
