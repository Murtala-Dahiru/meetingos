"use client";

/**
 * Calendar grid primitives — shared time-grid math and layout for the day
 * and week views: hour rows, event block positioning with overlap lanes,
 * and the current-time indicator. Pure presentation; state lives in the views.
 */

import * as React from "react";
import { cn } from "@/lib/utils";
import { formatInZone, minutesOfDayInZone } from "@/lib/calendar/tz";
import type { CalendarEventView } from "@/lib/calendar/model";

export const HOUR_HEIGHT = 56; // px per hour
export const DAY_START_HOUR = 0;
export const DAY_END_HOUR = 24;
export const GRID_HEIGHT = (DAY_END_HOUR - DAY_START_HOUR) * HOUR_HEIGHT;

export function minuteY(minutes: number): number {
  return ((minutes - DAY_START_HOUR * 60) / 60) * HOUR_HEIGHT;
}

/** Hour gutter labels: 12 AM, 1 AM … 11 PM. */
export function HourGutter({ timeZone }: { timeZone: string }) {
  return (
    <div className="w-14 shrink-0 select-none" aria-hidden="true">
      {Array.from({ length: 24 }, (_, hour) => (
        <div key={hour} className="relative" style={{ height: HOUR_HEIGHT }}>
          {hour > 0 ? (
            <span className="absolute -top-2 right-2 text-[11px] font-medium tabular-nums text-subtle-foreground">
              {formatInZone(new Date(2027, 0, 1, hour, 0), timeZone, { hour: "numeric" })}
            </span>
          ) : null}
        </div>
      ))}
    </div>
  );
}

/** Vertical grid lines background for one day column. */
export function DayGridLines({ className }: { className?: string }) {
  return (
    <div className={cn("relative", className)} aria-hidden="true" style={{ height: GRID_HEIGHT }}>
      {Array.from({ length: 24 }, (_, hour) => (
        <div
          key={hour}
          className={cn("absolute inset-x-0 border-t", hour === 0 ? "border-transparent" : "border-border/70")}
          style={{ top: hour * HOUR_HEIGHT }}
        />
      ))}
      {Array.from({ length: 24 }, (_, hour) => (
        <div
          key={`half-${hour}`}
          className="absolute inset-x-0 border-t border-dashed border-border/40"
          style={{ top: hour * HOUR_HEIGHT + HOUR_HEIGHT / 2 }}
        />
      ))}
    </div>
  );
}

/** The red "now" line; renders nothing outside today's column. */
export function NowIndicator({ timeZone, className }: { timeZone: string; className?: string }) {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- client-only clock start
    setNow(new Date());
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!now) return null;
  const minutes = minutesOfDayInZone(now, timeZone);
  if (minutes < DAY_START_HOUR * 60 || minutes > DAY_END_HOUR * 60) return null;
  return (
    <div
      className={cn("pointer-events-none absolute inset-x-0 z-20", className)}
      style={{ top: minuteY(minutes) }}
      aria-hidden="true"
    >
      <div className="relative h-px bg-danger-500">
        <span className="absolute -left-1 -top-[3px] size-[7px] rounded-full bg-danger-500" />
      </div>
    </div>
  );
}

/** Events laid out into overlap lanes within one day column. */
export function EventBlocks({
  events,
  timeZone,
  calendarId,
  onEventClick,
  compact,
}: {
  events: CalendarEventView[];
  timeZone: string;
  calendarId: string | null;
  onEventClick: (event: CalendarEventView) => void;
  compact?: boolean;
}) {
  const laidOut = React.useMemo(() => layoutEvents(events, timeZone), [events, timeZone]);
  return (
    <>
      {laidOut.map(({ event, top, height, leftPercent, widthPercent }) => (
        <button
          key={`${event.id}-${event.occurrenceStartUtc}`}
          type="button"
          onClick={() => onEventClick(event)}
          className={cn(
            "group absolute z-10 overflow-hidden rounded-md border px-2 py-1 text-left transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
            event.status === "cancelled"
              ? "border-border bg-surface/80 text-subtle-foreground line-through opacity-60"
              : event.status === "tentative"
                ? "border-dashed border-brand-300 bg-brand-50/70 text-brand-900 hover:shadow-sm"
                : "border-brand-200 bg-brand-50 text-brand-900 hover:shadow-sm",
            event.isDevelopment && "border-dashed",
            calendarId && "cursor-pointer",
          )}
          style={{
            top,
            height: Math.max(height, 18),
            left: `${leftPercent}%`,
            width: `calc(${widthPercent}% - 2px)`,
          }}
        >
          <span className="flex h-full flex-col gap-0.5">
            <span className="truncate text-[12px] font-semibold leading-4">{event.title}</span>
            {height >= 40 ? (
              <span className="truncate text-[11px] leading-4 text-brand-700/80">
                {formatInZone(new Date(event.startUtc), timeZone, { hour: "numeric", minute: "2-digit" })}
                {event.isRecurring ? " · repeats" : ""}
                {event.isDevelopment ? " · Dev" : ""}
              </span>
            ) : null}
            {height >= 66 && !compact ? (
              <span className="truncate text-[11px] leading-4 text-brand-700/60">{event.location}</span>
            ) : null}
          </span>
        </button>
      ))}
    </>
  );
}

interface Positioned {
  event: CalendarEventView;
  top: number;
  height: number;
  leftPercent: number;
  widthPercent: number;
}

/** Overlap layout: clusters of conflicting events split the column width. */
function layoutEvents(events: CalendarEventView[], timeZone: string): Positioned[] {
  const items = events
    .map((event) => {
      const start = minutesOfDayInZone(new Date(event.startUtc), timeZone);
      const endMinutes = start + (new Date(event.endUtc).getTime() - new Date(event.startUtc).getTime()) / 60_000;
      return { event, start, end: Math.min(endMinutes, DAY_END_HOUR * 60) };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);

  const positioned: Positioned[] = [];
  let cluster: typeof items = [];
  let clusterEnd = -1;

  const flush = () => {
    if (cluster.length === 0) return;
    // Assign lanes greedily within the cluster.
    const laneEnds: number[] = [];
    const lanes = cluster.map((item) => {
      let lane = laneEnds.findIndex((end) => end <= item.start);
      if (lane === -1) {
        lane = laneEnds.length;
        laneEnds.push(item.end);
      } else {
        laneEnds[lane] = item.end;
      }
      return lane;
    });
    const laneCount = laneEnds.length;
    cluster.forEach((item, index) => {
      positioned.push({
        event: item.event,
        top: minuteY(item.start),
        height: minuteY(item.end) - minuteY(item.start),
        leftPercent: (lanes[index]! / laneCount) * 100,
        widthPercent: 100 / laneCount,
      });
    });
    cluster = [];
    clusterEnd = -1;
  };

  for (const item of items) {
    if (cluster.length && item.start >= clusterEnd) flush();
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  flush();
  return positioned;
}
