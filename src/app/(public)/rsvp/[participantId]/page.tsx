import type { Metadata } from "next";
import { LinkProblem, PublicShell } from "@/components/booking/public-shell";
import { RsvpForm } from "@/components/booking/rsvp-form";
import { nextOccurrenceAfter } from "@/lib/server/calendar/reminders";
import { verifyLinkToken } from "@/lib/server/calendar/tokens";
import { prisma } from "@/lib/server/db";

export const metadata: Metadata = {
  title: "Your invitation",
  description: "Tell the organizer whether you can make it.",
  robots: { index: false },
  // The address holds the guest's key to this invitation.
  referrer: "no-referrer",
};

export default async function RsvpPage({
  params,
  searchParams,
}: {
  params: Promise<{ participantId: string }>;
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  const [{ participantId }, { token }] = await Promise.all([params, searchParams]);
  const participant =
    typeof token === "string" && verifyLinkToken("rsvp", participantId, token)
      ? await prisma.eventParticipant.findUnique({
          where: { id: participantId },
          select: {
            rsvp: true,
            role: true,
            event: { include: { exceptions: true, owner: { select: { name: true } } } },
          },
        })
      : null;
  if (!participant || participant.role === "organizer" || typeof token !== "string") {
    return <LinkProblem title="This invitation link doesn't work">It may have been copied only in part, or the invitation was withdrawn. Ask the organizer to send it again.</LinkProblem>;
  }
  const { event, rsvp } = participant;
  // Of a series, the next date matters, not the one it began with.
  const start = (event.recurrenceFreq && nextOccurrenceAfter(event, event.exceptions, new Date())?.startUtc) || event.startUtc;
  const end = new Date(start.getTime() + event.endUtc.getTime() - event.startUtc.getTime());
  return (
    <PublicShell>
      <RsvpForm
        participantId={participantId}
        token={token}
        initial={rsvp === "accepted" || rsvp === "declined" || rsvp === "tentative" ? rsvp : null}
        event={{
          title: event.title,
          organizerName: event.owner.name,
          location: event.location,
          startUtc: start.toISOString(),
          endUtc: end.toISOString(),
          timeZone: event.timeZone,
          isAllDay: event.isAllDay,
          repeats: event.recurrenceFreq,
          cancelled: event.status === "cancelled" || event.deletedAt !== null,
        }}
      />
    </PublicShell>
  );
}
