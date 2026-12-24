import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CalendarCheck, CalendarDays, MessagesSquare, Sparkles, Users, Video } from "lucide-react";
import { PageContainer } from "@/components/app/page-header";
import { AppBreadcrumbs } from "@/components/app/app-breadcrumbs";
import { LocalTime } from "@/components/ui/local-time";
import { MeetingWorkspacePreview } from "@/components/modules/meeting-workspace";
import { ReopenRoomButton } from "@/components/meetings/reopen-room-button";
import { transcriptionProvider } from "@/lib/server/meetings/transcription";
import { BookingPassportPanel } from "@/components/meetings/booking-passport";
import { MeetingTalkButtons } from "@/components/communicate/meeting-talk";
import { RoomLink } from "@/components/meetings/room-link";
import { PersonTrigger } from "@/components/people/person-popover";
import { personRefs } from "@/lib/server/people/person";
import { MeetingRecap } from "@/components/meetings/meeting-recap";
import { MeetingIntelligencePanel } from "@/components/intelligence/meeting-intelligence-panel";
import { MeetingWorkspaceClient } from "@/components/workspace/meeting-workspace-client";
import { Avatar, AvatarGroup } from "@/components/ui/avatar";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { getBookingPassport } from "@/lib/server/booking/passport";
import { prisma } from "@/lib/server/db";
import { currentOccurrenceId, reconcileRooms } from "@/lib/server/meetings/lifecycle";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, WorkspaceAccessError } from "@/lib/server/meetings/workspace-access";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Meeting workspace",
  description: "The persistent home of a meeting — before, during and after the call.",
};

/**
 * The persistent meeting workspace — Phase 5's meeting environment for the
 * same canonical MeetingRecord: prepare (Passport), work (agenda, notes,
 * whiteboard, documents, decisions, actions, polls — identical panels to
 * the live room, in real-time sync), and afterwards (outcomes, recap,
 * follow-up). Video joins from here into the same record's live room.
 */
export default async function MeetingWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  if (id === "preview") {
    return <MeetingWorkspacePreview />;
  }

  const viewer = await resolveWorkspaceViewer();
  if (!viewer.user) redirect("/sign-in");
  const access = await resolveWorkspaceAccess(id, viewer).catch((error: unknown) => {
    if (error instanceof WorkspaceAccessError) return error.code;
    throw error;
  });
  if (access === "not-found") notFound();
  if (access === "forbidden") {
    return (
      <PageContainer>
        <EmptyState
          icon={Video}
          title="This meeting is private"
          description="Only the organizer, invited people and those who took part can open its workspace."
          actions={
            <Link href={routes.app.meetings} className={buttonVariants({ variant: "outline" })}>
              Back to Meetings
            </Link>
          }
        />
      </PageContainer>
    );
  }
  await reconcileRooms({ id }).catch(() => undefined);

  const record = await prisma.meetingRecord.findUnique({
    where: { id },
    include: {
      user: { select: { name: true } },
      room: {
        include: {
          participants: { where: { joinedAt: { not: null }, removedAt: null }, orderBy: { joinedAt: "asc" } },
          recordings: { orderBy: { createdAt: "desc" } },
          transcripts: { orderBy: { offsetMs: "asc" }, include: { participant: { select: { name: true, userId: true } } } },
        },
      },
      calendarEvent: { select: { id: true, participants: { select: { name: true, emailAddress: true, role: true }, take: 20 } } },
    },
  });
  if (!record) notFound();

  // Only the person who was booked: a co-host may lead the room, but the
  // guest's answers were written to the owner of the booking page.
  const booking = record.userId === viewer.user.id ? await getBookingPassport(viewer.user, record.id) : null;

  const room = record.room;
  const live = room?.status === "active";
  const ended = record.status === "completed";
  const current = ended ? await currentOccurrenceId(record) : record.id;
  // Taking part once doesn't open the next occurrence.
  const next = current !== record.id && (await resolveWorkspaceAccess(current, viewer).catch(() => null)) ? current : record.id;
  const attendees = room?.participants ?? [];
  // eslint-disable-next-line react-hooks/purity -- rendered once per request on the server
  const staleBefore = Date.now() - 60 * 60_000;
  const recordings = (room?.recordings ?? [])
    .map((r) => ({
      id: r.id,
      // An upload that never arrived will not arrive any more.
      status: r.status === "processing" && r.updatedAt.getTime() < staleBefore ? "failed" : r.status,
      durationMs: r.durationMs ? Number(r.durationMs) : 0,
      sizeBytes: r.fileSizeBytes ? Number(r.fileSizeBytes) : 0,
      createdAt: r.createdAt.toISOString(),
    }));

  // What was said and recorded is for the host and for members who took part, as in the API that serves it.
  const tookPart = access.isHost || attendees.some((person) => person.userId === viewer.user!.id);

  const refs = access.isGuest ? new Map<string, string>() : await personRefs(viewer.user.id, attendees.map((person) => person.userId));

  // Guests see who took part, never the invitation list.
  const invited = access.isGuest ? [] : (record.calendarEvent?.participants ?? []).map((person) => person.name || person.emailAddress);
  const people = attendees.length > 0 ? attendees.map((person) => person.name) : invited.length > 0 ? invited : [record.user.name];

  const statusLabel = record.status === "completed" ? "Ended" : record.status === "cancelled" ? "Cancelled" : live ? "Live now" : "Scheduled";

  return (
    <div className="flex min-h-[calc(100svh-3rem-1px)] flex-col">
      {/* ── Passport header ─────────────────────────────────────── */}
      <header className="border-b px-4 pb-6 pt-5 sm:px-6 lg:px-10">
        <AppBreadcrumbs />
        <div className="mt-4 flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div className="min-w-0">
            <h1 className="text-[28px] font-semibold leading-9 tracking-[-0.026em] text-foreground">{record.title}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-2 text-body text-muted-foreground">
              <span className={cn("flex items-center gap-1.5 font-medium", live ? "text-live-700" : "text-foreground")}>
                {live ? <span className="size-1.5 animate-live-pulse rounded-full bg-live-600" aria-hidden="true" /> : null}
                {statusLabel}
              </span>
              {record.scheduledStartUtc ? (
                record.calendarEvent ? (
                  <Link href={`/calendar?event=${record.calendarEvent.id}`} className="underline-offset-4 hover:text-foreground hover:underline" title="Show in Calendar">
                    <LocalTime
                      iso={record.scheduledStartUtc.toISOString()}
                      options={{ weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }}
                    />
                  </Link>
                ) : (
                  <LocalTime
                    iso={record.scheduledStartUtc.toISOString()}
                    options={{ weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit" }}
                  />
                )
              ) : null}
            </p>
            {record.purpose && record.purpose !== "personal-room" ? <p className="mt-3 max-w-[68ch] text-[15px] leading-6 text-muted-foreground">{record.purpose}</p> : null}
            <div className="mt-4 flex items-center gap-3">
              <AvatarGroup>
                {people.slice(0, 6).map((name, index) => (
                  <Avatar key={index} name={name} size="sm" />
                ))}
              </AvatarGroup>
              <p className="min-w-0 truncate text-[13px] text-muted-foreground">
                {attendees.length > 0 ? `${attendees.length} took part, hosted by ${record.user.name}` : people.length > 1 ? `${people.length} invited, hosted by ${record.user.name}` : `Hosted by ${record.user.name}`}
              </p>
            </div>
            {access.isGuest ? null : <div className="mt-4 flex flex-wrap gap-2"><MeetingTalkButtons meetingId={record.id} title={record.title} share /></div>}
          </div>
          {ended && next !== record.id ? (
            <Link href={`/meetings/${next}`} className={cn(buttonVariants({ variant: "outline" }), "shrink-0 self-start")}>
              <CalendarDays aria-hidden="true" /> Next in this series
            </Link>
          ) : ended ? (
            access.isHost ? <ReopenRoomButton meetingId={record.id} /> : null
          ) : record.status === "cancelled" ? null : (
            <RoomLink meetingId={record.id} live={live} />
          )}
        </div>
      </header>

      <MeetingWorkspaceClient
        meetingId={record.id}
        isLive={live}
        sideSlot={
          <>
            {booking ? (
              <PassportSection id="ws-booking" icon={<CalendarCheck className="size-3.5" aria-hidden="true" />} title="Booking">
                <BookingPassportPanel passport={booking} />
              </PassportSection>
            ) : null}
            <PassportSection id="ws-intel" icon={<Sparkles className="size-3.5 text-brand-600" aria-hidden="true" />} title="Intelligence">
              <MeetingIntelligencePanel meetingId={record.id} />
            </PassportSection>

            <PassportSection id="ws-participants" icon={<Users className="size-3.5" aria-hidden="true" />} title={`${live ? "Took part so far" : ended ? "Took part" : "Joined"}${attendees.length ? ` · ${attendees.length}` : ""}`}>
              {attendees.length === 0 ? (
                <p className="text-[13px] text-muted-foreground">Nobody has joined this room yet.</p>
              ) : (
                <ul className="space-y-2">
                  {attendees.map((participant) => (
                    <li key={participant.id} className="flex items-center gap-2.5 text-[13px]">
                      <Avatar name={participant.name} size="xs" />
                      <span className="min-w-0 flex-1 truncate font-medium text-foreground">
                        {participant.userId && refs.has(participant.userId) ? (
                          <PersonTrigger person={refs.get(participant.userId)!} name={participant.name} className="max-w-full truncate align-bottom underline-offset-4 hover:underline">{participant.name}</PersonTrigger>
                        ) : participant.name}
                      </span>
                      <span className="shrink-0 text-caption capitalize text-muted-foreground">{participant.role}</span>
                    </li>
                  ))}
                </ul>
              )}
            </PassportSection>

            <PassportSection id="ws-recap" icon={<MessagesSquare className="size-3.5" aria-hidden="true" />} title="Recording and transcript">
              <MeetingRecap
                recordings={tookPart ? recordings : []}
                initialTranscript={tookPart ? (room?.transcripts ?? []).map((t) => ({ id: t.id, text: t.text, offsetMs: Number(t.offsetMs), speaker: t.participant?.name ?? null, person: refs.get(t.participant?.userId ?? "") ?? null })) : []}
                tookPart={tookPart}
                isHost={access.isHost && !["cohost", "facilitator"].includes(access.role)}
                canTranscribe={transcriptionProvider() !== null}
              />
            </PassportSection>
          </>
        }
      />
    </div>
  );
}

/** A flat section of the Passport column: heading + content, separated by a hairline. */
function PassportSection({
  id,
  icon,
  title,
  children,
}: {
  id: string;
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section aria-labelledby={id} className="border-t px-5 py-4">
      <h2 id={id} className="mb-3 flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
        <span className="text-muted-foreground">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}
