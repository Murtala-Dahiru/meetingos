"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowUpRight, Sparkles, Video } from "lucide-react";
import { Person } from "@/components/home/person";
import { HomePart, plural, textLink } from "@/components/home/shared";
import { useHome, useRefreshAt } from "@/components/home/use-home";
import { Avatar, AvatarGroup } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { capital } from "@/lib/home/clock";
import { timingOf, untilLabel, type DayPart, type NextMeeting } from "@/lib/home/model";
import { cn } from "@/lib/utils";

/**
 * The one framed panel on Home: the meeting that is running or comes next, and
 * whether it is ready. From ten minutes before it starts, joining is the only
 * loud thing on it.
 */

const PANEL = "overflow-hidden rounded-xl border shadow-sm";

export function NextMeetingSection({ onSchedule }: { onSchedule: () => void }) {
  return (
    <HomePart
      name="day"
      title="Your next meeting"
      className="order-2 md:col-span-2"
      fallback={
        <div className={cn(PANEL, "order-2 space-y-3 p-5 md:col-span-2")} aria-busy="true">
          <Skeleton className="h-3.5 w-24" />
          <Skeleton className="h-6 w-4/5" />
          <Skeleton className="h-3.5 w-2/5" />
          <Skeleton className="h-7 w-1/2" />
        </div>
      }
    >
      {(day) => <Panel day={day} onSchedule={onSchedule} />}
    </HomePart>
  );
}

function Panel({ day, onSchedule }: { day: DayPart; onSchedule: () => void }) {
  const { now } = useHome();
  const { next } = day;
  useRefreshAt(next?.endUtc);
  useRefreshAt(day.dayEndUtc);
  const planned = next ? timingOf(next, now) : null;
  // Somebody already in the room makes joining the point, whatever the plan says.
  const timing = next && planned ? { ...planned, soon: planned.soon || next.inRoom > 0 } : null;
  return (
    // On a phone a meeting that is about to start comes before everything else.
    <div className={cn("space-y-3 md:col-span-2", timing?.soon || day.live.length > 0 ? "-order-1" : "order-2")}>
      {day.live.map((room) => (
        <section key={room.id} aria-label={`${room.title} is running`} className={cn(PANEL, "flex items-center gap-3 border-live-200 px-4 py-3")}>
          <span className="size-1.5 shrink-0 animate-live-pulse rounded-full bg-live-600" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-body font-medium text-foreground">{room.title}</p>
            <p className="text-caption text-live-700">Running, {plural(room.inRoom, "person", "people")} in the room</p>
          </div>
          <Link href={`/meetings/join/${room.id}`} aria-label={`Join ${room.title}`} className={cn(buttonVariants({ variant: "live", size: "sm" }), "max-sm:h-11")}>
            Join
          </Link>
        </section>
      ))}
      {next && timing ? <Next key={next.key} meeting={next} then={day.then} timing={timing} /> : <Nothing onSchedule={onSchedule} />}
    </div>
  );
}

function Nothing({ onSchedule }: { onSchedule: () => void }) {
  return (
    <section id="next-meeting" className={cn(PANEL, "p-5")}>
      <h2 className="text-caption font-semibold text-muted-foreground">Next meeting</h2>
      <p className="mt-1.5 text-subtitle font-semibold text-foreground">Nothing in the next two weeks</p>
      <p className="mt-0.5 text-body text-muted-foreground">Meetings you plan or accept show here, ready to join.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" size="sm" className="max-sm:h-11" onClick={onSchedule}>
          Schedule a meeting
        </Button>
      </div>
    </section>
  );
}

function Next({ meeting, then, timing }: { meeting: NextMeeting; then: DayPart["then"]; timing: ReturnType<typeof timingOf> }) {
  const { clock, now } = useHome();
  const outside = meeting.joinHref !== null && !meeting.joinHref.startsWith("/");
  const left = Math.max(1, Math.ceil((Date.parse(meeting.endUtc) - now) / 60_000));
  const day = clock.day(meeting.startUtc);
  const prep = usePreparation(meeting.id);
  return (
    <section id="next-meeting" aria-labelledby="next-meeting-title" className={cn(PANEL, timing.soon && "border-live-200")}>
      <div className="p-5 group-data-[density=compact]/home:p-4">
        <div className="flex items-center justify-between gap-3 text-caption">
          <h2 className="font-semibold text-muted-foreground">{timing.live ? "Happening now" : "Next meeting"}</h2>
          <span className={cn("flex items-center gap-1.5 font-medium tabular-nums", timing.soon ? "text-live-700" : "text-muted-foreground")}>
            {timing.live ? <span className="size-1.5 animate-live-pulse rounded-full bg-live-600" aria-hidden="true" /> : null}
            {timing.live ? `${left} min left` : timing.minutes < 1 ? "Starts now" : capital(untilLabel(timing.minutes))}
          </span>
        </div>
        <h3 id="next-meeting-title" className="mt-2 text-[19px] font-semibold leading-6 tracking-[-0.015em]">
          <Link href={meeting.href} className="line-clamp-2 break-words rounded-sm text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
            {meeting.title}
          </Link>
        </h3>
        <p className="mt-1 text-body tabular-nums text-muted-foreground">
          {day === "today" ? "" : `${capital(day)}, `}
          {clock.time(meeting.startUtc)} – {clock.time(meeting.endUtc)}
          {meeting.location && !meeting.joinHref ? `, ${meeting.location}` : ""}
        </p>
        {meeting.purpose ? <p className="mt-2 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{meeting.purpose}</p> : null}
        <People meeting={meeting} />
        <Ready meeting={meeting} live={timing.live} />
        {timing.soon && meeting.joinHref ? <Join href={meeting.joinHref} outside={outside} live={timing.live} /> : null}
      </div>
      {!timing.live || then ? (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 border-t bg-surface px-5 py-2.5 group-data-[density=compact]/home:px-4 max-sm:[&_a]:min-h-11 max-sm:[&_button]:min-h-11">
          {!timing.soon && meeting.joinHref ? (
            <a href={meeting.joinHref} {...(outside ? { target: "_blank", rel: "noreferrer noopener" } : {})} className={buttonVariants({ variant: "outline", size: "sm" })}>
              {outside ? <ArrowUpRight aria-hidden="true" /> : <Video aria-hidden="true" />}
              {outside ? "Open the link" : "Open the room"}
            </a>
          ) : !timing.soon ? (
            <Link href={meeting.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Details
            </Link>
          ) : null}
          {meeting.canPrepare && !timing.live ? (
            <Button variant="ghost" size="sm" onClick={prep.run} loading={prep.busy}>
              {prep.busy ? null : <Sparkles className="text-brand-600" aria-hidden="true" />} Prepare me
            </Button>
          ) : null}
          {then ? (
            <p className="min-w-0 flex-1 basis-40 truncate py-1 text-caption text-muted-foreground">
              Then{" "}
              <Link href={then.href} className="font-medium text-foreground underline-offset-4 hover:underline">
                {then.title}
              </Link>{" "}
              at {clock.time(then.startUtc)}
            </p>
          ) : null}
        </div>
      ) : null}
      {prep.error ? (
        <p role="alert" className="border-t px-5 py-3 text-[13px] text-warning-700">
          {prep.error}
        </p>
      ) : null}
      {prep.brief ? (
        <div className="border-t px-5 py-4">
          {prep.brief.summary ? <p className="mb-3 text-body text-foreground">{prep.brief.summary}</p> : null}
          {prep.brief.sections.length === 0 ? <p className="text-body text-muted-foreground">There is nothing on record about this meeting yet: no earlier meetings with these people and no linked conversation.</p> : null}
          {prep.brief.sections.map((section) => (
            <div key={section.label} className="mt-3 first:mt-0">
              <p className="text-caption font-semibold text-muted-foreground">{section.label}</p>
              <ul className="mt-0.5 space-y-0.5 text-[13px] leading-5 text-foreground">
                {section.lines.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
          {prep.brief.sections.length > 0 ? <p className="mt-3 text-caption text-subtle-foreground">{prep.brief.summary ? "The summary is written by AI from these records." : "Put together from your own records."}</p> : null}
        </div>
      ) : null}
    </section>
  );
}

function Join({ href, outside, live }: { href: string; outside: boolean; live: boolean }) {
  const label = live ? "Join now" : "Join";
  const style = cn(buttonVariants({ variant: "live", size: "lg" }), "mt-4 w-full max-sm:h-11");
  return outside ? (
    <a href={href} target="_blank" rel="noreferrer noopener" className={style}>
      <ArrowUpRight aria-hidden="true" /> {label}
    </a>
  ) : (
    <Link href={href} className={style}>
      <Video aria-hidden="true" /> {label}
    </Link>
  );
}

function People({ meeting }: { meeting: NextMeeting }) {
  const { people } = meeting;
  if (people.length === 0) return null;
  const named = people.slice(0, 2);
  const more = meeting.others - named.length;
  const declined = people.filter((person) => person.rsvp === "declined").length;
  return (
    <div className="mt-3 flex items-center gap-2.5">
      <AvatarGroup aria-hidden="true">
        {people.slice(0, 4).map((person) => (
          <Avatar key={person.email} name={person.name} size="sm" />
        ))}
      </AvatarGroup>
      <p className="min-w-0 text-[13px] leading-5 text-muted-foreground">
        {named.map((person, index) => (
          <React.Fragment key={person.email}>
            {index > 0 ? (more > 0 ? ", " : " and ") : ""}
            <Person person={person.email} name={person.name} className="font-medium text-foreground underline-offset-4 hover:underline">
              {person.name}
            </Person>
          </React.Fragment>
        ))}
        {more > 0 ? ` and ${more} more` : ""}
        {declined > 0 ? `. ${declined} declined` : ""}
      </p>
    </div>
  );
}

/** One sentence on what is there and what is missing, not a checklist. */
function Ready({ meeting, live }: { meeting: NextMeeting; live: boolean }) {
  if (!meeting.meetingRecordId) return null;
  const href = `/meetings/${meeting.meetingRecordId}`;
  const parts = [
    meeting.inRoom > 0 ? <span key="room" className="font-medium text-live-700">{plural(meeting.inRoom, "person", "people")} in the room</span> : null,
    meeting.agenda.length > 0 ? <span key="agenda">{plural(meeting.agenda.length, "topic")} on the agenda</span> : null,
    meeting.documents > 0 ? <span key="files">{plural(meeting.documents, "file")}</span> : null,
    meeting.openActionCount > 0 ? (
      <Link key="actions" href={`${href}?tab=actions`} className="underline decoration-border-strong underline-offset-4 hover:decoration-foreground">
        {plural(meeting.openActionCount, "open action")}
      </Link>
    ) : null,
  ].filter((part) => part !== null);
  const bare = meeting.agenda.length === 0 && meeting.isOwner && meeting.others > 0 && !live;
  if (parts.length === 0 && !bare) return null;
  return (
    <div className="mt-3 border-t pt-3 text-[13px] leading-5 text-muted-foreground">
      <p>
        {parts.map((part, index) => (
          <React.Fragment key={index}>
            {index > 0 ? ", " : ""}
            {part}
          </React.Fragment>
        ))}
        {parts.length > 0 && bare ? ". " : ""}
        {bare ? (
          <>
            No agenda yet.{" "}
            <Link href={href} className={textLink}>
              Add one
            </Link>
          </>
        ) : null}
      </p>
      {meeting.agenda.length > 0 ? (
        <ol className="mt-1.5 list-inside list-decimal space-y-0.5 marker:tabular-nums marker:text-subtle-foreground">
          {meeting.agenda.slice(0, 3).map((topic, index) => (
            <li key={index} className="truncate text-foreground">
              {topic}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}

interface Brief {
  summary: string;
  sections: { label: string; lines: string[] }[];
}

/** The preparation the calendar offers, over the user's own records. */
function usePreparation(eventId: string) {
  const [state, setState] = React.useState<{ busy: boolean; error: string | null; brief: Brief | null }>({ busy: false, error: null, brief: null });
  const run = async () => {
    setState({ busy: true, error: null, brief: null });
    const answer = await fetch("/api/calendar/prep", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ eventId }) })
      .then((response) => response.json() as Promise<{ ok: boolean; message?: string } & Partial<Brief>>)
      .catch(() => ({ ok: false, message: "That didn’t get through. Try again." }) as { ok: boolean; message?: string } & Partial<Brief>);
    setState(
      answer.ok
        ? { busy: false, error: null, brief: { summary: answer.summary ?? "", sections: (answer.sections ?? []).filter((section) => section.lines.length > 0 && section.label !== "Agenda") } }
        : { busy: false, error: answer.message ?? "Preparation isn’t available right now.", brief: null },
    );
  };
  return { ...state, run };
}
