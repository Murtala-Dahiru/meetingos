"use client";

/**
 * Meetings & Video — the canonical MeetingRecord list (upcoming / past),
 * created by the Calendar, Inbox scheduling, and the assistant. Video rooms
 * open only when a live room exists; scheduled meetings are labeled as such
 * (no fake join links).
 */

import * as React from "react";
import Link from "next/link";
import { CalendarDays, Disc, History, MessagesSquare, MonitorUp, Video } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { SegmentedControl } from "@/components/ui/segmented";
import { formatInZone } from "@/lib/calendar/tz";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

type MeetingsScope = "upcoming" | "past" | "recordings";

export interface MeetingRecordView {
  id: string;
  title: string;
  purpose: string;
  status: string;
  startUtc: string | null;
  timeZone: string;
  agenda: string[];
  prepNotes: string;
  eventStatus: string | null;
  eventId: string | null;
  participants: { name: string; email: string; rsvp: string }[];
  hasLiveRoom: boolean;
}

const nativeFeatures = [
  {
    icon: Video,
    title: "Native video",
    body: "No plugins or borrowed meeting links — the call lives in the workspace.",
  },
  {
    icon: MonitorUp,
    title: "Agenda & notes",
    body: "Shared preparation and notes docked beside the stage.",
  },
  {
    icon: MessagesSquare,
    title: "Recap & recording",
    body: "Every call distilled into Memory automatically.",
  },
];

export function MeetingsView({ upcoming, past }: { upcoming: MeetingRecordView[]; past: MeetingRecordView[] }) {
  const [scope, setScope] = React.useState<MeetingsScope>("upcoming");

  return (
    <PageContainer>
      <PageHeader
        title="Meetings & Video"
        description="Native video meetings with the agenda, notes, and people beside the stage."
        actions={
          <>
            <SegmentedControl
              aria-label="Meetings scope"
              value={scope}
              onValueChange={(value) => setScope(value as MeetingsScope)}
              options={[
                { value: "upcoming", label: "Upcoming" },
                { value: "past", label: "Past" },
                { value: "recordings", label: "Recordings" },
              ]}
            />
            <Link
              href={routes.app.calendar}
              className={cn(
                buttonVariants({ variant: "primary", size: "sm" }),
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              )}
            >
              <CalendarDays aria-hidden="true" />
              Schedule a meeting
            </Link>
          </>
        }
      />

      <div className="mt-8">
        <Card>
          <CardContent className="pt-6">
            {scope === "upcoming" ? (
              upcoming.length === 0 ? (
                <EmptyState
                  icon={Video}
                  title="No upcoming meetings"
                  description="Meetings scheduled in Calendar (or drafted from an email) appear here with their agenda and preparation."
                  actions={
                    <Link
                      href={routes.app.calendar}
                      className={cn(
                        buttonVariants({ variant: "outline", size: "sm" }),
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      )}
                    >
                      Go to Calendar
                    </Link>
                  }
                />
              ) : (
                <ul className="divide-y">
                  {upcoming.map((meeting) => (
                    <MeetingRow key={meeting.id} meeting={meeting} />
                  ))}
                </ul>
              )
            ) : null}
            {scope === "past" ? (
              past.length === 0 ? (
                <EmptyState
                  icon={History}
                  title="No past meetings"
                  description="Completed meetings gather here with their recaps, decisions, and action items — ready for Memory."
                />
              ) : (
                <ul className="divide-y">
                  {past.map((meeting) => (
                    <MeetingRow key={meeting.id} meeting={meeting} />
                  ))}
                </ul>
              )
            ) : null}
            {scope === "recordings" ? (
              <EmptyState
                icon={Disc}
                title="No recordings"
                description="Recordings of native meetings will live here, searchable by what was said and decided. The native video service ships in a later phase."
              />
            ) : null}
          </CardContent>
        </Card>
      </div>

      <div className="mt-8 grid gap-5 sm:grid-cols-3">
        {nativeFeatures.map((feature) => (
          <Card key={feature.title}>
            <CardContent className="pt-5">
              <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
                <feature.icon className="size-4.5" aria-hidden="true" />
              </span>
              <p className="mt-3 text-sm font-medium text-foreground">{feature.title}</p>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{feature.body}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </PageContainer>
  );
}

function MeetingRow({ meeting }: { meeting: MeetingRecordView }) {
  const when = meeting.startUtc
    ? formatInZone(new Date(meeting.startUtc), meeting.timeZone, {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : "Time to be confirmed";

  return (
    <li>
      <Link
        href={routes.app.meetingWorkspace(meeting.id)}
        className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 py-3 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
      >
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm font-medium text-foreground">{meeting.title}</span>
            {meeting.eventStatus === "tentative" ? <Badge variant="outline">Draft</Badge> : null}
            {meeting.status === "cancelled" ? <Badge variant="danger">Cancelled</Badge> : null}
            {meeting.hasLiveRoom ? <Badge variant="brand">Live room</Badge> : null}
          </span>
          <span className="mt-0.5 block truncate text-xs text-subtle-foreground">
            {when}
            {meeting.participants.length > 0
              ? ` · ${meeting.participants.map((participant) => participant.name).slice(0, 3).join(", ")}`
              : ""}
            {meeting.agenda.length > 0 ? ` · ${meeting.agenda.length} agenda item${meeting.agenda.length === 1 ? "" : "s"}` : ""}
          </span>
        </span>
        <span className="shrink-0 text-xs text-subtle-foreground">
          {meeting.hasLiveRoom ? "Join" : "Open workspace"}
        </span>
      </Link>
    </li>
  );
}
