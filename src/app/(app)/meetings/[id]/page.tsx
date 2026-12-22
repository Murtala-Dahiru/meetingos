import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { CalendarDays, MessagesSquare, Sparkles, Users, Video } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { MeetingWorkspacePreview } from "@/components/modules/meeting-workspace";
import { MeetingRecap } from "@/components/meetings/meeting-recap";
import { MeetingIntelligencePanel } from "@/components/intelligence/meeting-intelligence-panel";
import { MeetingWorkspaceClient } from "@/components/workspace/meeting-workspace-client";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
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

  const user = await getSessionUser();
  if (!user) redirect("/sign-in");

  const record = await prisma.meetingRecord.findUnique({
    where: { id },
    include: {
      user: { select: { name: true } },
      room: {
        include: {
          participants: { orderBy: { joinedAt: "asc" } },
          recordings: { orderBy: { createdAt: "desc" } },
          transcripts: { orderBy: { offsetMs: "asc" } },
        },
      },
      calendarEvent: { select: { id: true } },
    },
  });
  if (!record) notFound();

  const isOrganizer = record.userId === user.id;
  const isParticipant = record.room?.participants.some((p) => p.userId === user.id) ?? false;
  if (!isOrganizer && !isParticipant) {
    return (
      <PageContainer>
        <EmptyState
          icon={Video}
          title="This meeting is private"
          description="Only the organizer and admitted participants can open this meeting's workspace."
          actions={
            <Link href={routes.app.meetings} className={buttonVariants({ variant: "outline" })}>
              Back to Meetings
            </Link>
          }
        />
      </PageContainer>
    );
  }

  const room = record.room;
  const live = room?.status === "active";
  const attendees = room?.participants ?? [];
  const recordings = (room?.recordings ?? [])
    .filter((r) => r.status === "completed")
    .map((r) => ({
      id: r.id,
      status: r.status,
      durationMs: r.durationMs ? Number(r.durationMs) : 0,
      sizeBytes: r.fileSizeBytes ? Number(r.fileSizeBytes) : 0,
      createdAt: r.createdAt.toISOString(),
    }));

  return (
    <PageContainer>
      <PageHeader
        title={record.title}
        description={`Hosted by ${record.user.name}${record.scheduledStartUtc ? ` · ${record.scheduledStartUtc.toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : ""}`}
        actions={
          <Link
            href={`/meetings/join/${record.id}`}
            className={cn(buttonVariants({ variant: live ? "primary" : "outline" }), "gap-2")}
          >
            <Video className="size-4" aria-hidden="true" />
            {live ? "Join live room" : "Enter room"}
          </Link>
        }
      />

      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Badge variant={record.status === "completed" ? "neutral" : live ? "danger" : "brand"}>
          {record.status === "completed" ? "Ended" : live ? "Live" : "Scheduled"}
        </Badge>
        {record.calendarEvent ? (
          <Link
            href="/calendar"
            className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <CalendarDays className="size-3.5" aria-hidden="true" /> Linked calendar event
          </Link>
        ) : null}
      </div>

      <MeetingWorkspaceClient
        meetingId={record.id}
        isLive={live}
        sideSlot={
          <>
            {/* Phase 6 — AI meeting intelligence (prep brief, readiness,
                suggestions, catch-up, post-meeting summary) */}
            <section aria-labelledby="ws-intel" className="space-y-2">
              <h2 id="ws-intel" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                <Sparkles className="size-4" aria-hidden="true" /> Intelligence
              </h2>
              <MeetingIntelligencePanel meetingId={record.id} />
            </section>

            {/* Participants */}
            <section aria-labelledby="ws-participants" className="space-y-2">
              <h2 id="ws-participants" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                <Users className="size-4" aria-hidden="true" /> Participants ({attendees.length})
              </h2>
              <ul className="space-y-1.5 rounded-xl border bg-background p-3 shadow-xs">
                {attendees.length === 0 ? (
                  <li className="text-sm text-muted-foreground">Nobody has joined this room yet.</li>
                ) : (
                  attendees.map((participant) => (
                    <li key={participant.id} className="flex items-center justify-between gap-2 text-sm">
                      <span className="truncate font-medium">{participant.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground">{participant.role}</span>
                    </li>
                  ))
                )}
              </ul>
            </section>

            {/* Recordings + transcript (Phase 4 recap, same canonical records) */}
            <section aria-labelledby="ws-recap" className="space-y-2">
              <h2 id="ws-recap" className="flex items-center gap-2 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
                <MessagesSquare className="size-4" aria-hidden="true" /> Recording &amp; transcript
              </h2>
              <div className="rounded-xl border bg-background p-3 shadow-xs">
                <MeetingRecap
                  recordings={recordings}
                  initialTranscript={(room?.transcripts ?? []).map((t) => ({ id: t.id, text: t.text }))}
                  isHost={isOrganizer}
                />
              </div>
            </section>
          </>
        }
      />
    </PageContainer>
  );
}
