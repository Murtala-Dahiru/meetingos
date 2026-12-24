"use client";

import * as React from "react";
import Link from "next/link";
import { SectionTitle } from "@/components/app/page-header";
import { HomePart, rowHover, rowSpace, textLink, CoverLink } from "@/components/home/shared";
import { useHome } from "@/components/home/use-home";
import { Skeleton } from "@/components/ui/skeleton";
import { minutesOfDayInZone } from "@/lib/calendar/tz";
import { capital } from "@/lib/home/clock";
import type { DayPart, HomeEvent } from "@/lib/home/model";
import { cn } from "@/lib/utils";

/**
 * The day drawn to scale: bars on an hour line, labels that run on until the
 * next event starts, and the current time in the live colour. The empty
 * stretches are the free time, so nothing has to say so. On phones the same
 * events read as a list.
 */

const DAY_START = 8 * 60;
const DAY_END = 18 * 60;
const LANE = 58;

export function TodaySection({ className }: { className?: string }) {
  return (
    <HomePart
      name="day"
      title="Today"
      className={className}
      // The next meeting is the same part, and already says that it didn't load.
      quiet
      fallback={
        <section className={className} aria-busy="true">
          <SectionTitle title="Today" />
          <Skeleton className="mt-3 h-28 rounded-xl" />
        </section>
      }
    >
      {(day) => (
        <section id="today" aria-labelledby="today-title" className={className}>
          <SectionTitle
            id="today-title"
            title="Today"
            action={
              <Link href="/calendar" className={cn(textLink, "text-[13px] max-sm:flex max-sm:min-h-11 max-sm:items-center")}>
                Calendar
              </Link>
            }
          />
          <DayRibbon day={day} />
          <After events={day.upcoming} />
        </section>
      )}
    </HomePart>
  );
}

function After({ events }: { events: HomeEvent[] }) {
  const { clock } = useHome();
  if (events.length === 0) return null;
  return (
    <>
      <h3 className="pb-1 pt-4 text-caption font-semibold text-muted-foreground">After today</h3>
      <ul className="-mx-3">
        {events.slice(0, 3).map((event) => (
          <li key={event.key} className={cn(rowHover, rowSpace, "flex items-baseline gap-4 max-sm:flex-wrap max-sm:gap-x-4 max-sm:gap-y-0")}>
            <span className="w-44 shrink-0 text-[13px] tabular-nums text-muted-foreground max-sm:order-2 max-sm:w-full">
              {event.days ? `${capital(clock.dayOfKey(event.days.from))}, all day` : capital(clock.when(event.startUtc))}
            </span>
            <CoverLink href={event.href} className="min-w-0 flex-1 truncate text-body font-medium text-foreground">
              {event.title}
            </CoverLink>
            {event.myRsvp === "pending" ? <span className="shrink-0 text-caption text-muted-foreground">Not answered</span> : null}
          </li>
        ))}
      </ul>
    </>
  );
}

function DayRibbon({ day }: { day: DayPart }) {
  const { clock, now } = useHome();
  const dayStart = Date.parse(day.dayStartUtc);
  const dayEnd = Date.parse(day.dayEndUtc);
  const allDay = day.events.filter((event) => event.isAllDay);
  const minutes = (iso: string) => {
    const at = Date.parse(iso);
    // What began yesterday or runs past midnight is cut at the edge of the day.
    return at <= dayStart ? 0 : at >= dayEnd ? 24 * 60 : minutesOfDayInZone(new Date(at), clock.timeZone);
  };
  const timed = day.events
    .filter((event) => !event.isAllDay)
    .map((event) => {
      const start = minutes(event.startUtc);
      const past = event.over || Date.parse(event.endUtc) <= now;
      return { event, start, end: Math.min(24 * 60, Math.max(start + 10, minutes(event.endUtc))), past, live: !past && !event.tentative && Date.parse(event.startUtc) <= now, lane: 0, labelEnd: 0 };
    })
    .sort((a, b) => a.start - b.start);

  const from = Math.floor(Math.min(DAY_START, ...timed.map((entry) => entry.start)) / 60) * 60;
  const to = Math.ceil(Math.max(DAY_END, ...timed.map((entry) => entry.end)) / 60) * 60;
  const at = (minute: number) => ((minute - from) / (to - from)) * 100;

  // A lane holds events whose labels don't collide; a label needs about an hour.
  const laneEnds: number[] = [];
  for (const entry of timed) {
    let lane = laneEnds.findIndex((end) => end <= entry.start);
    if (lane < 0) lane = laneEnds.push(0) - 1;
    entry.lane = lane;
    laneEnds[lane] = Math.max(entry.end, entry.start + (to - from) / 8);
  }
  for (const entry of timed) {
    entry.labelEnd = timed.find((other) => other.lane === entry.lane && other.start > entry.start)?.start ?? to;
  }
  const nextKey = timed.find((entry) => !entry.past && !entry.event.tentative)?.event.key;
  const nowMinute = now >= dayStart && now < dayEnd ? minutesOfDayInZone(new Date(now), clock.timeZone) : -1;
  const showNow = nowMinute >= from && nowMinute <= to;
  const step = to - from > 12 * 60 ? 120 : 60;
  const ticks = Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);
  const hour = (minute: number) => {
    const value = Math.floor(minute / 60) % 24;
    return clock.hour12 ? `${value % 12 || 12} ${value < 12 ? "AM" : "PM"}` : `${String(value).padStart(2, "0")}:00`;
  };
  const time = (entry: (typeof timed)[number]) =>
    entry.live ? <span className="font-medium text-live-700">Now</span> : `${clock.time(entry.event.startUtc)}${entry.event.tentative ? ", not confirmed" : entry.event.myRsvp === "pending" ? ", not answered" : ""}`;
  const open = (entry: (typeof timed)[number]) => entry.event.tentative || entry.event.myRsvp === "pending";
  const nothing = (
    <>
      No events today.{" "}
      <Link href="/calendar?new=1" className={textLink}>
        Plan something
      </Link>
    </>
  );

  return (
    <div className="pt-3">
      <div className="relative hidden select-none rounded-xl bg-surface px-5 pb-4 pt-3 md:block">
        <div className="relative h-5" aria-hidden="true">
          {ticks.map((tick, index) => (
            <span
              key={tick}
              style={{ left: `${at(tick)}%` }}
              className={cn(
                "absolute whitespace-nowrap text-2xs tabular-nums text-subtle-foreground",
                index === ticks.length - 1 ? "-translate-x-full" : index > 0 && "-translate-x-1/2",
                // The current time takes the place of the hour it would cover.
                showNow && Math.abs(at(tick) - at(nowMinute)) < 7.5 && "invisible",
              )}
            >
              {hour(tick)}
            </span>
          ))}
        </div>
        <ol className="relative mt-1" style={{ height: Math.max(1, laneEnds.length) * LANE }}>
          {ticks.map((tick) => (
            <li key={tick} aria-hidden="true" className="absolute inset-y-0 w-px bg-border" style={{ left: `${at(tick)}%` }} />
          ))}
          {timed.length === 0 ? <li className="absolute left-0 top-4 bg-surface pr-4 text-body text-muted-foreground">{nothing}</li> : null}
          {timed.map((entry) => {
            const { event, start, end, past, live, lane, labelEnd } = entry;
            return (
              <li key={event.key} className="absolute" style={{ left: `${at(start)}%`, width: `${at(labelEnd) - at(start)}%`, top: lane * LANE + 6 }}>
                <Link href={event.href} title={event.title} className="group block rounded-md pr-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                  <span
                    className={cn(
                      "block h-2.5 rounded-[3px] transition-colors",
                      live ? "bg-live-600" : past ? "bg-border-strong" : open(entry) ? "border border-dashed border-brand-600" : event.key === nextKey ? "bg-brand-600" : "bg-brand-300 group-hover:bg-brand-400",
                    )}
                    style={{ width: `${Math.min(100, ((end - start) / (labelEnd - start)) * 100)}%` }}
                  />
                  <span className={cn("mt-1.5 block truncate text-[13px] font-medium leading-[18px]", past ? "text-subtle-foreground" : "text-foreground group-hover:text-brand-700")}>{event.title}</span>
                  <span className="block truncate text-caption tabular-nums text-muted-foreground">{time(entry)}</span>
                </Link>
              </li>
            );
          })}
          {showNow ? (
            <li className="pointer-events-none absolute -top-6 bottom-0" style={{ left: `${at(nowMinute)}%` }}>
              <span className="absolute left-0 top-0 -translate-x-1/2 whitespace-nowrap rounded bg-live-600 px-1.5 text-2xs font-semibold tabular-nums text-white">{clock.time(new Date(now).toISOString())}</span>
              <span className="absolute bottom-0 left-0 top-4 w-px bg-live-600" aria-hidden="true" />
            </li>
          ) : null}
        </ol>
      </div>

      <ol className="divide-y rounded-xl bg-surface px-4 md:hidden">
        {timed.length === 0 ? <li className="py-4 text-body text-muted-foreground">{nothing}</li> : null}
        {timed.map((entry) => (
          <li key={entry.event.key}>
            <Link href={entry.event.href} className="flex min-h-12 items-center gap-3 py-2.5">
              <span className={cn("h-8 w-[3px] shrink-0 rounded-full", entry.live ? "bg-live-600" : entry.past ? "bg-border-strong" : entry.event.key === nextKey ? "bg-brand-600" : "bg-brand-300")} aria-hidden="true" />
              <span className={cn("min-w-0 flex-1 truncate text-body font-medium", entry.past ? "text-subtle-foreground" : "text-foreground")}>{entry.event.title}</span>
              <span className="shrink-0 text-caption tabular-nums text-muted-foreground">{time(entry)}</span>
            </Link>
          </li>
        ))}
      </ol>

      {allDay.length > 0 ? (
        <p className="mt-2 text-caption text-muted-foreground">
          All day:{" "}
          {allDay.map((event, index) => (
            <React.Fragment key={event.key}>
              {index > 0 ? ", " : ""}
              <Link href={event.href} className="underline-offset-4 hover:underline">
                {event.title}
              </Link>
            </React.Fragment>
          ))}
        </p>
      ) : null}
    </div>
  );
}
