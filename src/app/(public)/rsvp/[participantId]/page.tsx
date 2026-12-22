import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarCheck2, Clock, Video } from "lucide-react";
import { prisma } from "@/lib/server/db";
import { verifyRsvpToken } from "@/lib/server/calendar/invitations";
import { formatInZone } from "@/lib/calendar/tz";
import { RsvpForm } from "@/components/booking/rsvp-form";
import { Logo } from "@/components/shared/logo";

export const metadata: Metadata = {
  title: "Respond to your invitation",
  description: "Confirm your attendance — no account needed.",
};

export default async function RsvpPage({
  params,
  searchParams,
}: {
  params: Promise<{ participantId: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const { participantId } = await params;
  const { token } = await searchParams;
  if (!token || !verifyRsvpToken(participantId, token)) notFound();

  const participant = await prisma.eventParticipant.findUnique({
    where: { id: participantId },
    include: { event: true },
  });
  if (!participant) notFound();

  const { event } = participant;
  const when = formatInZone(event.startUtc, event.timeZone, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });
  const until = formatInZone(event.endUtc, event.timeZone, { hour: "numeric", minute: "2-digit" });

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-surface px-4 py-12">
      <Link href="/" className="mb-8" aria-label="MeetingOS home">
        <Logo />
      </Link>
      <div className="w-full max-w-md rounded-2xl border bg-background p-8 shadow-sm">
        <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-subtle-foreground">
          <CalendarCheck2 className="size-3.5" aria-hidden="true" />
          Invitation
        </p>
        <h1 className="mt-3 text-xl font-semibold text-foreground">{event.title}</h1>
        <dl className="mt-4 space-y-2 text-sm text-muted-foreground">
          <div className="flex items-start gap-2">
            <Clock className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <p>
              {when} – {until}
            </p>
          </div>
          {event.location ? (
            <div className="flex items-start gap-2">
              <Video className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <p>{event.location}</p>
            </div>
          ) : null}
        </dl>
        <div className="mt-6 border-t pt-6">
          <RsvpForm
            participantId={participant.id}
            token={token}
            initialResponse={
              participant.rsvp === "accepted" || participant.rsvp === "declined" || participant.rsvp === "tentative"
                ? participant.rsvp
                : null
            }
          />
        </div>
      </div>
      <p className="mt-6 text-xs text-subtle-foreground">Sent by MeetingOS — responses update the organizer&apos;s calendar.</p>
    </main>
  );
}
