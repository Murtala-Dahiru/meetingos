import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { cache } from "react";
import { BookingFlow } from "@/components/booking/booking-flow";
import { LinkProblem, PublicShell } from "@/components/booking/public-shell";
import { getPublicBookingProfile } from "@/lib/server/booking/service";

const loadProfile = cache(getPublicBookingProfile);

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const profile = await loadProfile((await params).slug);
  if (!profile) return { title: "Booking page not found", robots: { index: false } };
  return { title: profile.heading, description: profile.bio || `Choose a time to meet with ${profile.name}.` };
}

/** Public booking page: guests need no account. */
export default async function BookingPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ type?: string | string[] }>;
}) {
  const [{ slug }, { type }] = await Promise.all([params, searchParams]);
  // Links shared before every meeting had its own address.
  if (typeof type === "string" && /^[a-z0-9-]{2,60}$/.test(type)) redirect(`/book/${encodeURIComponent(slug)}/${type}`);
  const profile = await loadProfile(slug);
  if (!profile) {
    return <LinkProblem title="This booking page doesn't exist">The address may have changed. Ask your host for their current booking link.</LinkProblem>;
  }
  return (
    <PublicShell wide>
      <BookingFlow profile={profile} initialType={null} />
    </PublicShell>
  );
}
