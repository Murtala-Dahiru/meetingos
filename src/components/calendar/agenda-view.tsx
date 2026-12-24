"use client";

import * as React from "react";
import { CalendarPlus, ListChecks, MapPin, Repeat, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { eventDays, eventKey } from "@/lib/calendar/layout";
import { MEETING_KIND_LABELS, RSVP_LABELS, VIDEO_PROVIDER_LABELS, type CalendarEventView } from "@/lib/calendar/model";
import { dayKeyInZone, shiftDayKey } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";
import { colorStyle, dayText, durationText, minutesOf, needsReply, timeText, type Clock } from "./format";

/** Reading list of what is ahead, one ruled section per day. */
export function AgendaView({
  days,
  events,
  clock,
  now,
  onOpen,
  onCreateOn,
  dense = false,
}: {
  days: string[];
  events: CalendarEventView[];
  clock: Clock;
  now: Date;
  onOpen: (event: CalendarEventView) => void;
  onCreateOn: (dayKey: string) => void;
  /** One day under the month grid on phones: no headings for empty days. */
  dense?: boolean;
}) {
  const today = dayKeyInZone(now, clock.zone);
  const sections = React.useMemo(() => {
    const map = new Map<string, CalendarEventView[]>();
    for (const event of events) {
      const { startKey, endKey } = eventDays(event, clock.zone);
      for (const day of days) if (day >= startKey && day < endKey) map.set(day, [...(map.get(day) ?? []), event]);
    }
    return days
      .filter((day) => map.has(day) || day === today || dense)
      .map((day) => ({
        day,
        items: (map.get(day) ?? []).sort((a, b) => Number(b.isAllDay) - Number(a.isAllDay) || a.startUtc.localeCompare(b.startUtc)),
      }));
  }, [days, events, clock.zone, today, dense]);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className={cn("mx-auto max-w-4xl px-4 sm:px-6", dense ? "py-3" : "py-2")}>
        {sections.map(({ day, items }) => (
          <section key={day} className="grid border-b py-4 last:border-b-0 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-4" aria-label={dayText(day, { weekday: "long", month: "long", day: "numeric" })}>
            <h2 className="flex items-baseline gap-2 pb-2 sm:sticky sm:top-4 sm:self-start sm:pt-2">
              <span className={cn("text-title-3 font-semibold tabular-nums", day === today ? "text-brand-700" : "text-foreground")}>{Number(day.slice(8))}</span>
              <span className={cn("text-caption", day === today ? "font-medium text-brand-700" : "text-subtle-foreground")}>
                {day === today ? "Today" : day === shiftDayKey(today, 1) ? "Tomorrow" : `${dayText(day, { weekday: "short" })}, ${dayText(day, { month: "short" })}`}
              </span>
            </h2>
            {items.length === 0 ? (
              <div className="flex items-center justify-between gap-3 py-1.5">
                <p className="text-body text-muted-foreground">Nothing scheduled</p>
                <Button variant="ghost" size="xs" onClick={() => onCreateOn(day)}>
                  <CalendarPlus aria-hidden="true" /> Add event
                </Button>
              </div>
            ) : (
              <ul className="-mx-2">
                {items.map((event) => (
                  <li key={eventKey(event)}>
                    <AgendaRow event={event} day={day} clock={clock} past={new Date(event.endUtc) < now} current={new Date(event.startUtc) <= now && new Date(event.endUtc) > now && !event.isAllDay} onOpen={() => onOpen(event)} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
        {!dense && sections.every((section) => section.items.length === 0) ? (
          <p className="py-6 text-center text-body text-muted-foreground">No events in the next {days.length} days.</p>
        ) : null}
      </div>
    </div>
  );
}

function AgendaRow({ event, day, clock, past, current, onOpen }: { event: CalendarEventView; day: string; clock: Clock; past: boolean; current: boolean; onOpen: () => void }) {
  const guests = event.participants.filter((person) => person.role !== "organizer");
  const people = event.access === "guest" ? [event.organizerName ?? "Organizer"] : guests.map((person) => person.name);
  const accepted = guests.filter((person) => person.rsvp === "accepted").length;
  // On a later day of a longer event only its end is news.
  const continued = !event.isAllDay && eventDays(event, clock.zone).startKey < day;
  const lastDay = eventDays(event, clock.zone).endKey === shiftDayKey(day, 1);
  const video = event.videoProvider !== "none" ? VIDEO_PROVIDER_LABELS[event.videoProvider] : event.videoUrl ? "Video link" : null;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "grid w-full grid-cols-[4.75rem_3px_minmax(0,1fr)_auto] items-start gap-x-3 rounded-lg px-2 py-2 text-left transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
        past && "opacity-65",
      )}
      style={colorStyle(event.colorToken)}
    >
      <span className="text-[13px] leading-5 tabular-nums text-foreground">
        {event.isAllDay || (continued && !lastDay) ? "All day" : continued ? `Until ${timeText(event.endUtc, clock)}` : timeText(event.startUtc, clock)}
        {event.isAllDay || continued ? null : <span className="block text-caption text-subtle-foreground">{durationText(minutesOf(event))}</span>}
      </span>
      <span aria-hidden="true" className={cn("mt-0.5 h-full min-h-8 rounded-full", event.status === "tentative" ? "border border-dashed border-[var(--c)]" : "bg-[var(--c)]")} />
      <span className="min-w-0">
        <span className={cn("block text-body font-semibold text-foreground", event.myRsvp === "declined" && "line-through")}>{event.title}</span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-caption text-muted-foreground [&_svg]:size-3.5 [&_svg]:shrink-0">
          {people.length ? (
            <span>
              {people.slice(0, 2).join(", ")}
              {people.length > 2 ? ` and ${people.length - 2} more` : ""}
            </span>
          ) : null}
          {event.meetingKind !== "other" && event.meetingKind !== "custom" ? <span>{MEETING_KIND_LABELS[event.meetingKind]}</span> : null}
          {event.location ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin aria-hidden="true" />
              <span className="truncate">{event.location}</span>
            </span>
          ) : null}
          {video ? (
            <span className="inline-flex items-center gap-1">
              <Video aria-hidden="true" /> {video}
            </span>
          ) : null}
          {event.isRecurring ? (
            <span className="inline-flex items-center gap-1">
              <Repeat aria-hidden="true" /> Repeats
            </span>
          ) : null}
          {event.agenda.length ? (
            <span className="inline-flex items-center gap-1">
              <ListChecks aria-hidden="true" /> Agenda ready
            </span>
          ) : null}
        </span>
      </span>
      <span className="pt-0.5 text-right text-caption">
        {current ? <span className="block font-medium text-brand-700">Now</span> : null}
        {needsReply(event) ? (
          <span className="block font-medium text-warning-700">Reply needed</span>
        ) : event.myRsvp ? (
          <span className="block text-muted-foreground">{RSVP_LABELS[event.myRsvp]}</span>
        ) : event.status === "tentative" ? (
          <span className="block text-muted-foreground">Tentative</span>
        ) : guests.length ? (
          <span className="block tabular-nums text-muted-foreground">
            {accepted} of {guests.length} going
          </span>
        ) : null}
      </span>
    </button>
  );
}
