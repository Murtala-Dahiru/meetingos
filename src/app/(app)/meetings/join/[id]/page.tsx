import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { JoinScreen, LinkGone } from "@/components/meetings/join-screen";
import { prisma } from "@/lib/server/db";
import { linkTokenFor, meetPath } from "@/lib/server/meetings/guest-access";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = {
  title: "Join meeting",
  description: "Join a MeetingOS video meeting.",
  robots: { index: false, follow: false },
};

/**
 * The join page for people with an account, by the meeting's id. Without one
 * the way in is the meeting's link: see /meet. Invitations sent before those
 * links existed lead there, until the organizer resets the link.
 */
export default async function JoinMeetingPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (await getSessionUser()) return <JoinScreen meetingId={id} link={null} />;
  const old = await prisma.meetingGuestAccess.findUnique({ where: { meetingRecordId: id }, select: { idLinkOpen: true } });
  if (old?.idLinkOpen) redirect(meetPath(await linkTokenFor(id)));
  return <LinkGone signInTo={`/meetings/join/${encodeURIComponent(id)}`} />;
}
