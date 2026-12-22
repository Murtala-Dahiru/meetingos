"use client";

import * as React from "react";
import Link from "next/link";
import {
  ArrowRight,
  CalendarCheck,
  CheckCircle2,
  CircleSlash,
  FileText,
  ListTodo,
  Sparkles,
  Video,
} from "lucide-react";import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { NextMeetingCard as NextMeetingData } from "@/lib/server/home/today";

/**
 * Flagship next-meeting card — the one meeting that matters next, with
 * preparation status, outstanding actions, and direct navigation into the
 * workspace, the pre-join flow, and a grounded AI prep brief (reusing the
 * Phase 3 calendar preparation endpoint).
 */

function formatStartsIn(minutes: number | null): string | null {
  if (minutes === null) return null;
  if (minutes <= 0) return "starting now";
  if (minutes < 60) return `in ${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`;
}

export function NextMeetingCard({ meeting }: { meeting: NextMeetingData | null }) {
  const [prep, setPrep] = React.useState<{ summary: string; sections: { heading: string; body: string }[] } | null>(null);
  const [prepBusy, setPrepBusy] = React.useState(false);
  const [prepError, setPrepError] = React.useState<string | null>(null);

  const runPrep = async () => {
    if (prepBusy || !meeting) return;
    setPrepBusy(true);
    setPrepError(null);
    try {
      const response = await fetch("/api/calendar/prep", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ eventId: meeting.eventId }),
      });
      const data = await response.json();
      if (!data.ok) {
        setPrepError(data.message ?? "Preparation is unavailable right now.");
        return;
      }
      setPrep({ summary: data.summary, sections: data.sections ?? [] });
    } catch {
      setPrepError("The request was interrupted. Please try again.");
    } finally {
      setPrepBusy(false);
    }
  };

  if (!meeting) {
    return (
      <Card id="next-meeting">
        <CardHeader>
          <CardTitle>Next meeting</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
              <CalendarCheck className="size-4" aria-hidden="true" />
            </span>
            <div>
              <p className="text-sm font-medium text-foreground">Nothing on the calendar ahead</p>
              <p className="mt-1 text-sm text-muted-foreground">
                When you schedule a meeting it appears here with preparation and quick actions.
              </p>
              <Link
                href="/calendar"
                className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 underline-offset-4 hover:underline"
              >
                Open Calendar
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </CardContent>
      </Card>
    );
  }

  const startsIn = formatStartsIn(meeting.startsInMinutes);
  const participantNames = meeting.participants.map((p) => p.name);

  return (
    <Card id="next-meeting" className="overflow-hidden">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle>Next meeting</CardTitle>
        {meeting.isLive ? (
          <Badge variant="brand" className="gap-1.5">
            <span className="size-1.5 animate-pulse rounded-full bg-brand-600" aria-hidden="true" />
            Live now
          </Badge>
        ) : startsIn ? (
          <Badge variant="outline">{startsIn}</Badge>
        ) : null}
      </CardHeader>
      <CardContent>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              href={meeting.meetingRecordId ? `/meetings/${meeting.meetingRecordId}` : `/calendar?event=${meeting.eventId}`}
              className="text-base font-semibold tracking-tight text-foreground underline-offset-4 hover:text-brand-700 hover:underline"
            >
              {meeting.title}
            </Link>
            <p className="mt-1 text-sm text-muted-foreground">
              {meeting.timeLabel} · {meeting.durationMinutes} min
              {participantNames.length > 0 ? ` · ${participantNames.slice(0, 3).join(", ")}${participantNames.length > 3 ? ` +${participantNames.length - 3}` : ""}` : ""}
            </p>
            {meeting.purpose ? <p className="mt-1 line-clamp-2 text-xs text-subtle-foreground">{meeting.purpose}</p> : null}
          </div>
          <Badge variant="outline" className="capitalize">{meeting.meetingKind.replace(/-/g, " ")}</Badge>
        </div>

        {/* Preparation status */}
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {meeting.prep.agendaPlanned > 0 ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border bg-surface px-2.5 py-1 text-xs text-muted-foreground">
              <CheckCircle2 className="size-3.5 text-success-600" aria-hidden="true" />
              {meeting.prep.agendaPlanned} agenda item{meeting.prep.agendaPlanned === 1 ? "" : "s"}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed bg-surface px-2.5 py-1 text-xs text-subtle-foreground">
              <CircleSlash className="size-3.5" aria-hidden="true" />
              No agenda yet
            </span>
          )}
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-surface px-2.5 py-1 text-xs text-muted-foreground">
            <FileText className="size-3.5" aria-hidden="true" />
            {meeting.prep.documents} document{meeting.prep.documents === 1 ? "" : "s"}
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-full border bg-surface px-2.5 py-1 text-xs text-muted-foreground">
            <ListTodo className="size-3.5" aria-hidden="true" />
            {meeting.prep.openActions} open action{meeting.prep.openActions === 1 ? "" : "s"}
          </span>
        </div>

        {/* Outstanding actions for this meeting */}
        {meeting.outstandingActions.length > 0 ? (
          <ul className="mt-4 space-y-1.5">
            {meeting.outstandingActions.map((action) => (
              <li key={action.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate text-foreground">{action.title}</span>
                <span className="shrink-0 text-xs capitalize text-subtle-foreground">{action.status}</span>
              </li>
            ))}
          </ul>
        ) : null}

        {/* Quick actions */}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button
            variant="primary"
            size="sm"
            onClick={runPrep}
            disabled={prepBusy}
          >
            <Sparkles className={cn("size-3.5", prepBusy && "animate-pulse")} aria-hidden="true" />
            {prepBusy ? "Preparing…" : "Prepare with AI"}
          </Button>
          {meeting.meetingRecordId ? (
            <>
              <Link
                href={`/meetings/join/${meeting.meetingRecordId}`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <Video className="size-3.5" aria-hidden="true" />
                {meeting.isLive ? "Join" : "Pre-join"}
              </Link>
              <Link
                href={`/meetings/${meeting.meetingRecordId}`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                Open workspace
              </Link>
            </>
          ) : (
            <Link
              href={`/calendar?event=${meeting.eventId}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              View in Calendar
            </Link>
          )}
        </div>

        {prepError ? <p className="mt-3 text-sm text-warning-700">{prepError}</p> : null}
        {prep ? (
          <div className="mt-4 rounded-xl border bg-surface/60 p-4">
            <p className="text-sm font-medium text-foreground">{prep.summary}</p>
            {prep.sections.length > 0 ? (
              <dl className="mt-3 space-y-2.5">
                {prep.sections.map((section) => (
                  <div key={section.heading}>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-subtle-foreground">{section.heading}</dt>
                    <dd className="mt-0.5 text-sm leading-relaxed text-foreground">{section.body}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            <p className="mt-3 text-[11px] text-subtle-foreground">AI-generated from records you can access — verify specifics in the workspace.</p>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
