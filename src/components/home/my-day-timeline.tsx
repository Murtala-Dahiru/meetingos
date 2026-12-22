"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarDays, Clock, Coffee, TriangleAlert } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { TodaySnapshot } from "@/lib/server/home/today";

/**
 * My Day — a chronological timeline of today in the user's timezone: events
 * with live/past state, prep notes on meeting events, factual free windows,
 * and a current-time marker. Rendering happens client-side from the
 * server-provided timezone so the marker stays honest.
 */

function minutesOfDay(iso: string, timeZone: string): number {
  const date = new Date(iso);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}

function formatTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function MyDayTimeline({ day, timeZone }: { day: TodaySnapshot["day"]; timeZone: string }) {
  const [nowMinutes, setNowMinutes] = React.useState<number | null>(null);

  React.useEffect(() => {
    const tick = () => setNowMinutes(minutesOfDay(new Date().toISOString(), timeZone));
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => window.clearInterval(timer);
  }, [timeZone]);

  const timed = day.items.filter((item) => !item.isAllDay);
  const nextIndex = timed.findIndex((item) => !item.isPast);

  return (
    <Card id="my-day">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle>My day</CardTitle>
        <Badge variant="outline" className="font-normal">{timeZone}</Badge>
      </CardHeader>
      <CardContent>
        {day.conflicts.length > 0 ? (
          <div className="mb-4 rounded-lg border border-warning-200 bg-warning-50 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-warning-700">
              <TriangleAlert className="size-3.5" aria-hidden="true" />
              {day.conflicts.length} scheduling conflict{day.conflicts.length === 1 ? "" : "s"} today
            </p>
            <ul className="mt-1.5 space-y-1">
              {day.conflicts.slice(0, 2).map((conflict) => (
                <li key={`${conflict.aTitle}-${conflict.bTitle}`} className="text-xs leading-relaxed text-warning-700">
                  {conflict.aTitle} overlaps {conflict.bTitle} at {conflict.overlapLabel}
                </li>
              ))}
            </ul>
            <Link href="/calendar" className="mt-2 inline-block text-xs font-medium text-warning-700 underline-offset-4 hover:underline">
              Resolve in Calendar
            </Link>
          </div>
        ) : null}

        {day.items.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title="Your day is clear"
            description="Nothing scheduled for today — events appear here as you schedule them."
            actions={
              <Link
                href="/calendar"
                className="text-sm font-medium text-brand-700 underline-offset-4 hover:underline"
              >
                Schedule something
              </Link>
            }
          />
        ) : (
          <ol className="relative space-y-0">
            {/* Time rail */}
            <span className="absolute bottom-2 left-[3.25rem] top-2 w-px bg-border" aria-hidden="true" />
            {day.items.map((item, index) => {
              const isNext = !item.isPast && index === nextIndex;
              const startMinutes = item.isAllDay ? null : minutesOfDay(item.startUtc, timeZone);
              const showNowMarker =
                nowMinutes !== null &&
                startMinutes !== null &&
                !item.isPast &&
                timed.findIndex((t) => !t.isPast) === index &&
                nowMinutes < startMinutes;
              return (
                <React.Fragment key={`${item.id}-${item.occurrenceStartUtc}`}>
                  {showNowMarker ? (
                    <li className="relative flex items-center gap-3 pb-3 pl-1">
                      <span className="w-12 shrink-0 text-right text-[11px] font-semibold tabular-nums text-brand-600">
                        {String(Math.floor(nowMinutes / 60)).padStart(2, "0")}:{String(nowMinutes % 60).padStart(2, "0")}
                      </span>
                      <span className="relative z-10 size-2 shrink-0 rounded-full bg-brand-600 ring-4 ring-brand-100" aria-hidden="true" />
                      <span className="text-[11px] font-medium uppercase tracking-wide text-brand-600">Now</span>
                    </li>
                  ) : null}
                  <li className="relative flex items-start gap-3 py-2.5">
                    <span
                      className={cn(
                        "w-12 shrink-0 pt-0.5 text-right text-xs font-medium tabular-nums",
                        item.isPast ? "text-subtle-foreground" : "text-foreground",
                      )}
                    >
                      {item.isAllDay ? "All day" : formatTime(item.startUtc, timeZone)}
                    </span>
                    <span
                      className={cn(
                        "relative z-10 mt-1.5 size-2 shrink-0 rounded-full border-2 border-background",
                        item.isLive
                          ? "animate-pulse bg-brand-600"
                          : item.isPast
                            ? "bg-border-strong"
                            : isNext
                              ? "bg-brand-500"
                              : "bg-border-strong",
                      )}
                      aria-hidden="true"
                    />
                    <Link
                      href={
                        item.meetingRecordId
                          ? `/meetings/${item.meetingRecordId}`
                          : `/calendar?event=${item.id}`
                      }
                      className={cn(
                        "group min-w-0 flex-1 rounded-lg px-2 py-1 -mx-2 transition-colors hover:bg-surface",
                        item.isPast && "opacity-60",
                      )}
                    >
                      <span className="flex items-center gap-2">
                        <span className={cn("truncate text-sm font-medium", item.isPast ? "text-muted-foreground" : "text-foreground")}>
                          {item.title}
                        </span>
                        {item.isLive ? <Badge variant="brand" className="h-4 px-1.5 text-[10px]">Live</Badge> : null}
                      </span>
                      <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-subtle-foreground">
                        {item.location ? <span className="truncate">{item.location}</span> : null}
                        <span className="inline-flex items-center gap-1">
                          <Clock className="size-3" aria-hidden="true" />
                          {item.durationMinutes}m
                        </span>
                        {item.prepLabel ? <span className="truncate">Prep: {item.prepLabel}</span> : null}
                      </span>
                    </Link>
                  </li>
                </React.Fragment>
              );
            })}
          </ol>
        )}

        {day.freeWindows.length > 0 ? (
          <div className="mt-3 space-y-1.5 border-t pt-3">
            {day.freeWindows.map((window) => (
              <p key={window.startUtc} className="flex items-center gap-2 text-xs text-muted-foreground">
                <Coffee className="size-3.5 text-subtle-foreground" aria-hidden="true" />
                {window.label}
              </p>
            ))}
          </div>
        ) : null}

        {day.pendingInvitations.length > 0 ? (
          <div className="mt-3 rounded-lg border border-brand-200 bg-brand-50/50 p-3">
            <p className="text-xs font-semibold text-brand-700">
              {day.pendingInvitations.length} invitation{day.pendingInvitations.length === 1 ? "" : "s"} awaiting your response
            </p>
            <ul className="mt-1.5 space-y-1">
              {day.pendingInvitations.slice(0, 2).map((invitation) => (
                <li key={invitation.eventId} className="text-xs leading-relaxed text-brand-800">
                  {invitation.organizer} invited you: {invitation.title} — {invitation.timeLabel}
                </li>
              ))}
            </ul>
            <Link href="/calendar" className="mt-2 inline-block text-xs font-medium text-brand-700 underline-offset-4 hover:underline">
              Respond in Calendar
            </Link>
          </div>
        ) : null}

        {day.upcoming.length > 0 ? (
          <div className="mt-3 border-t pt-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-subtle-foreground">Coming up</p>
            <ul className="mt-1.5 space-y-1.5">
              {day.upcoming.map((event) => (
                <li key={event.id} className="flex items-center justify-between gap-3 text-sm">
                  <Link href={event.href} className="min-w-0 flex-1 truncate text-foreground underline-offset-4 hover:text-brand-700 hover:underline">
                    {event.title}
                  </Link>
                  <span className="shrink-0 text-xs text-subtle-foreground">{event.timeLabel}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
