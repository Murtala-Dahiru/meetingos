import type { Metadata } from "next";
import { JoinScreen, LinkGone } from "@/components/meetings/join-screen";
import { findLink } from "@/lib/server/meetings/guest-access";

export const metadata: Metadata = {
  title: "Join meeting",
  description: "Join a MeetingOS video meeting in your browser.",
  // The address holds the secret of the meeting.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** A meeting's link: opens for everybody, with or without an account. */
export default async function MeetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const link = await findLink(token);
  if (!link || link.revokedAt) return <LinkGone />;
  return <JoinScreen meetingId={link.meetingRecordId} link={{ token, email: link.email }} />;
}
