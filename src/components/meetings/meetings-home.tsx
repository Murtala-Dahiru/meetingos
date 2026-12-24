"use client";

/**
 * The Meetings Hub: what runs now, what comes next and what to do before it,
 * what past meetings left behind, and the series they belong to. Everything
 * shown is read from the meetings themselves; starting, joining and
 * scheduling happen here too.
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, Check, Copy, History, Link2, Loader2, MoreHorizontal, Repeat, Search, ShieldCheck, Video } from "lucide-react";
import { setRsvpAction } from "@/app/(app)/calendar/actions";
import { PageHeader } from "@/components/app/page-header";
import { MeetingAccessDialog } from "@/components/meetings/meeting-access-dialog";
import { ScheduleMeetingDialog } from "@/components/meetings/schedule-meeting-dialog";
import { PersonTrigger } from "@/components/people/person-popover";
import { Avatar, AvatarGroup } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { LocalTime } from "@/components/ui/local-time";
import { SegmentedControl } from "@/components/ui/segmented";
import { daysAway, displayYear, showTime } from "@/lib/display-clock";
import type { HubData, HubMeeting, HubSeries } from "@/lib/meetings/hub";
import { useRunningMeeting } from "@/lib/meetings/running";
import { pastedJoinPath } from "@/lib/meetings/join";
import { copyWhenReady, meetingLink } from "@/lib/meetings/share";
import { cn } from "@/lib/utils";

type View = "overview" | "upcoming" | "history" | "recurring";

const TIME = { hour: "numeric", minute: "2-digit" } as const;
const DAY = { weekday: "short", month: "short", day: "numeric" } as const;
type RowAction = (what: "copy" | "access", meeting: HubMeeting) => void;
/** What a row can do beyond opening the meeting. */
const RowActions = React.createContext<RowAction>(() => undefined);
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

export function MeetingsHome({ data }: { data: HubData }) {
  const router = useRouter();
  const [view, setView] = React.useState<View>("overview");
  const [query, setQuery] = React.useState("");
  const [dialog, setDialog] = React.useState<"join" | "schedule" | null>(null);
  const [starting, setStarting] = React.useState(false);
  const [message, setMessage] = React.useState<{ tone: "error" | "info"; text: string } | null>(null);
  const [access, setAccess] = React.useState<HubMeeting | null>(null);
  const { live, upcoming, history, series } = data;

  const rowAction = React.useCallback<RowAction>((what, meeting) => {
    if (what === "access") return setAccess(meeting);
    void copyWhenReady(meetingLink(meeting.id)).then((problem) =>
      setMessage(problem ? { tone: "error", text: problem } : { tone: "info", text: `The link to “${meeting.title}” is copied. It opens without an account.` }),
    );
  }, []);

  async function startNow() {
    setStarting(true);
    setMessage(null);
    const response = await fetch("/api/meetings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as { ok: boolean; meeting?: { joinPath: string }; message?: string } | null;
    if (answer?.ok && answer.meeting) return router.push(answer.meeting.joinPath);
    setStarting(false);
    setMessage({ tone: "error", text: answer?.message ?? "The meeting couldn't be started. Check your connection." });
  }

  const wanted = query.trim().toLowerCase();
  const matches = (meeting: HubMeeting) =>
    [meeting.title, meeting.purpose, meeting.organizerName, ...meeting.agenda, ...meeting.people.map((person) => person.name)].some((text) =>
      text.toLowerCase().includes(wanted),
    );
  const schedule = (
    <Button variant="outline" size="sm" onClick={() => setDialog("schedule")}>
      <CalendarPlus aria-hidden="true" /> Schedule a meeting
    </Button>
  );

  return (
    <RowActions value={rowAction}>
      <PageHeader
        title="Meetings"
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setDialog("join")}>
              <Link2 aria-hidden="true" /> Join
            </Button>
            <Button variant="outline" size="sm" onClick={() => setDialog("schedule")}>
              <CalendarPlus aria-hidden="true" /> Schedule
            </Button>
            <Button size="sm" onClick={() => void startNow()} disabled={starting}>
              {starting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Video aria-hidden="true" />}
              {starting ? "Starting…" : "Start now"}
            </Button>
          </>
        }
      />
      {message ? (
        <p
          role={message.tone === "error" ? "alert" : "status"}
          className={cn("mt-4 rounded-lg px-3 py-2 text-sm", message.tone === "error" ? "bg-danger-50 text-danger-700" : "bg-surface text-foreground")}
        >
          {message.text}
        </p>
      ) : null}

      <div className="mt-5 flex flex-col gap-3 border-b pb-3 sm:flex-row sm:items-center sm:justify-between">
        <SegmentedControl<View>
          size="sm"
          aria-label="Show"
          className="self-start"
          options={[
            { value: "overview", label: "Overview" },
            { value: "upcoming", label: "Upcoming" },
            { value: "history", label: "History" },
            { value: "recurring", label: "Recurring" },
          ]}
          value={view}
          onValueChange={setView}
        />
        <Input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search meetings, topics or people"
          aria-label="Search meetings"
          leadingIcon={<Search aria-hidden="true" />}
          className="h-8 sm:w-72"
        />
      </div>

      {wanted ? (
        <MeetingList
          meetings={[...live, ...upcoming, ...history].filter(matches)}
          empty={<EmptyState className="py-16" icon={Search} title="Nothing found" description="Try another title, topic or person." />}
        />
      ) : view === "overview" ? (
        <Overview data={data} schedule={schedule} onShow={setView} />
      ) : view === "upcoming" ? (
        <MeetingList
          meetings={[...live, ...upcoming]}
          empty={<EmptyState className="py-16" icon={Video} title="Nothing scheduled" description="Meetings from your calendar with a MeetingOS room show up here." actions={schedule} />}
        />
      ) : view === "history" ? (
        <MeetingList
          meetings={history}
          empty={<EmptyState className="py-16" icon={History} title="No past meetings" description="After a meeting, its decisions, actions and recordings stay here." />}
        />
      ) : (
        <SeriesList series={series} schedule={schedule} />
      )}

      <JoinDialog open={dialog === "join"} onOpenChange={(open) => setDialog(open ? "join" : null)} />
      {dialog === "schedule" ? (
        <ScheduleMeetingDialog
          templates={data.templates}
          onClose={() => setDialog(null)}
          onScheduled={(title, warnings, invited) => {
            setDialog(null);
            setMessage({ tone: "info", text: [`“${title}” is scheduled and in your calendar. ${invited === 0 ? "Nobody was invited yet." : invited === 1 ? "One person is invited." : `${invited} people are invited.`}`, ...warnings].join(" ") });
            router.refresh();
          }}
        />
      ) : null}
      {access ? <MeetingAccessDialog meeting={access} onClose={() => setAccess(null)} /> : null}
    </RowActions>
  );
}

/* ── Overview ───────────────────────────────────────────────────────────────── */

function Overview({ data, schedule, onShow }: { data: HubData; schedule: React.ReactNode; onShow: (view: View) => void }) {
  const { live, upcoming, history, myActions, approvals } = data;
  const inBrowser = useInBrowser();
  const running = useRunningMeeting();
  const [next, ...later] = upcoming;
  const invitations = later.filter((meeting) => meeting.invitation && !meeting.invitation.answered);
  const today = inBrowser ? later.filter((meeting) => meeting.startUtc && dayLabel(meeting.startUtc) === "Today") : [];
  const recent = history.filter((meeting) => meeting.state === "ended").slice(0, 4);

  return (
    <div className="grid gap-x-12 gap-y-8 pt-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="min-w-0 space-y-8">
        {live.map((meeting) => (
          <section key={meeting.id} aria-label={`Live: ${meeting.title}`} className="flex flex-wrap items-center gap-4 rounded-xl border border-live-200 bg-live-50 p-5">
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-caption font-semibold text-live-700">
                <span className="size-1.5 animate-live-pulse rounded-full bg-live-600" aria-hidden="true" />
                {running?.meetingId === meeting.id ? "You're in this meeting" : "Live now"} · {plural(meeting.inRoom, "person", "people")} in the room
              </p>
              <h2 className="mt-0.5 truncate text-subtitle font-semibold text-foreground">{meeting.title}</h2>
            </div>
            <Link href={`/meetings/join/${meeting.id}`} className={buttonVariants({ size: "sm" })}>
              <Video aria-hidden="true" /> {running?.meetingId === meeting.id ? "Return" : "Join"}
            </Link>
            <RowMenu meeting={meeting} />
          </section>
        ))}

        {next ? (
          <NextMeeting meeting={next} />
        ) : live.length === 0 ? (
          <section aria-labelledby="next-up" className="rounded-xl bg-surface px-6 py-10 sm:px-8">
            <h2 id="next-up" className="text-title-3 font-semibold text-foreground">
              Nothing scheduled ahead
            </h2>
            <p className="mt-1 max-w-md text-body text-muted-foreground">Schedule a meeting with an agenda, or start one now and send the link. Its notes, decisions and actions are kept here afterwards.</p>
            <div className="mt-4">{schedule}</div>
          </section>
        ) : null}

        {invitations.length > 0 ? (
          <section aria-labelledby="invitations">
            <h2 id="invitations" className="border-b pb-2.5 text-[15px] font-semibold text-foreground">
              Waiting for your answer
            </h2>
            <ul className="divide-y">
              {invitations.map((meeting) => (
                <li key={meeting.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                  <div className="min-w-0 flex-1 basis-56">
                    <Link href={`/meetings/${meeting.id}`} className="block truncate text-body font-medium text-foreground hover:underline">
                      {meeting.title}
                    </Link>
                    <p className="truncate text-caption tabular-nums text-muted-foreground">
                      <When meeting={meeting} withDay /> · {meeting.organizerName}
                    </p>
                  </div>
                  <Answer meeting={meeting} />
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {today.length > 0 ? (
          <section aria-labelledby="later-today">
            <h2 id="later-today" className="border-b pb-2.5 text-[15px] font-semibold text-foreground">
              Later today
            </h2>
            <ul className="-mx-3 pt-1">
              {today.map((meeting) => (
                <MeetingRow key={meeting.id} meeting={meeting} />
              ))}
            </ul>
          </section>
        ) : null}

        {recent.length > 0 ? (
          <section aria-labelledby="recent">
            <div className="flex items-baseline justify-between border-b pb-2.5">
              <h2 id="recent" className="text-[15px] font-semibold text-foreground">
                Recently finished
              </h2>
              <button type="button" onClick={() => onShow("history")} className="text-caption font-medium text-brand-700 hover:underline">
                See all
              </button>
            </div>
            <ul className="-mx-3 pt-1">
              {recent.map((meeting) => (
                <MeetingRow key={meeting.id} meeting={meeting} withDay />
              ))}
            </ul>
          </section>
        ) : null}
      </div>

      <aside className="min-w-0 space-y-7">
        {approvals.length > 0 ? (
          <section aria-labelledby="approvals">
            <h2 id="approvals" className="text-[15px] font-semibold text-foreground">
              Decisions waiting for you
            </h2>
            <ul className="mt-2 space-y-2.5">
              {approvals.map((item) => (
                <li key={item.id}>
                  <Link href={`/meetings/${item.meetingId}`} className="block text-body font-medium text-foreground hover:underline">
                    {item.title}
                  </Link>
                  <p className="truncate text-caption text-muted-foreground">
                    {item.proposedByName} · {item.meetingTitle}
                  </p>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section aria-labelledby="my-actions">
          <h2 id="my-actions" className="text-[15px] font-semibold text-foreground">
            Your actions
          </h2>
          {myActions.length === 0 ? (
            <p className="mt-2 text-body text-muted-foreground">No open actions from meetings.</p>
          ) : (
            <ul className="mt-2 space-y-2.5">
              {myActions.map((item) => (
                <li key={item.id}>
                  <Link href={`/meetings/${item.meetingId}`} className="block text-body font-medium text-foreground hover:underline">
                    {item.title}
                  </Link>
                  <p className="truncate text-caption text-muted-foreground">
                    {item.dueAt ? (
                      <span className={inBrowser && new Date(item.dueAt) < new Date() ? "font-medium text-danger-700" : undefined}>
                        Due <LocalTime iso={item.dueAt} options={{ month: "short", day: "numeric" }} /> ·{" "}
                      </span>
                    ) : null}
                    {item.meetingTitle}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
        <PersonalRoom path={data.personalJoinPath} />
      </aside>
    </div>
  );
}

function NextMeeting({ meeting }: { meeting: HubMeeting }) {
  const now = useMinute();
  const minutes = now && meeting.startUtc ? Math.round((Date.parse(meeting.startUtc) - now) / 60_000) : null;
  const soon = minutes !== null && minutes <= 10;
  const others = meeting.people;
  const waiting = meeting.people.filter((person) => person.rsvp === "pending" || person.rsvp === "needs-action").length;
  return (
    <section aria-labelledby="next-up" className="overflow-hidden rounded-2xl border shadow-sm md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,300px)]">
      <div className="flex min-w-0 flex-col p-6 sm:p-7">
        <p className={cn("text-[13px] font-medium tabular-nums", soon ? "text-live-700" : "text-brand-700")}>
          {minutes === null ? "Next" : minutes <= 0 ? "Starting now" : `Next, ${untilLabel(minutes)}`}
        </p>
        <h2 id="next-up" className="mt-1.5 text-[26px] font-semibold leading-8 tracking-[-0.024em] text-foreground">
          {meeting.title}
        </h2>
        <p className="mt-1.5 text-body tabular-nums text-muted-foreground">
          <When meeting={meeting} withDay />
        </p>
        {meeting.purpose ? <p className="mt-3 max-w-[60ch] text-[15px] leading-6 text-muted-foreground">{meeting.purpose}</p> : null}
        <div className="mt-5 flex items-center gap-3">
          {others.length > 0 ? (
            <>
              <AvatarGroup>
                {others.slice(0, 5).map((person, index) =>
                  person.email ? <PersonTrigger key={index} person={person.email} name={person.name} tabIndex={-1} className="rounded-full"><Avatar name={person.name} /></PersonTrigger> : <Avatar key={index} name={person.name} />,
                )}
              </AvatarGroup>
              <p className="min-w-0 text-[13px] leading-5 text-muted-foreground">
                <span className="block truncate text-foreground">
                  {others.slice(0, 3).map((person, index) => (
                    <React.Fragment key={index}>
                      {index > 0 ? ", " : null}
                      {person.email ? <PersonTrigger person={person.email} name={person.name} className="underline-offset-4 hover:underline">{person.name}</PersonTrigger> : person.name}
                    </React.Fragment>
                  ))}
                  {others.length > 3 ? ` and ${others.length - 3} more` : ""}
                </span>
                {waiting > 0 ? `${waiting} ${waiting === 1 ? "hasn't" : "haven't"} answered yet` : meeting.isOrganizer ? "Everyone has answered" : `Hosted by ${meeting.organizerName}`}
              </p>
            </>
          ) : (
            <p className="text-[13px] text-muted-foreground">Nobody is invited yet.</p>
          )}
        </div>
        <div className="mt-auto flex flex-wrap gap-2 pt-6">
          <Link href={`/meetings/join/${meeting.id}`} className={buttonVariants({ variant: soon ? "live" : "primary" })}>
            <Video aria-hidden="true" /> {soon ? "Join" : "Open the room"}
          </Link>
          <Link href={`/meetings/${meeting.id}`} className={buttonVariants({ variant: "outline" })}>
            {meeting.agenda.length > 0 ? "Prepare" : "Add an agenda"}
          </Link>
          <RowMenu meeting={meeting} />
        </div>
        {meeting.invitation && !meeting.invitation.answered ? (
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t pt-4">
            <p className="text-[13px] text-muted-foreground">{meeting.organizerName} is waiting for your answer</p>
            <Answer meeting={meeting} />
          </div>
        ) : null}
      </div>
      <div className="border-t bg-surface p-6 sm:p-7 md:border-l md:border-t-0">
        <h3 className="text-[13px] font-semibold text-foreground">Agenda</h3>
        {meeting.agenda.length > 0 ? (
          <ol className="mt-3 space-y-3">
            {meeting.agenda.slice(0, 5).map((topic, index) => (
              <li key={index} className="flex gap-3 text-body leading-5 text-foreground">
                <span className="w-3 shrink-0 text-right tabular-nums text-subtle-foreground">{index + 1}</span>
                <span className="min-w-0">{topic}</span>
              </li>
            ))}
            {meeting.agenda.length > 5 ? <li className="pl-6 text-[13px] text-muted-foreground">and {meeting.agenda.length - 5} more</li> : null}
          </ol>
        ) : (
          <p className="mt-2 text-body text-muted-foreground">No topics yet. Two or three are enough to keep people on track.</p>
        )}
      </div>
    </section>
  );
}

/** Yes, maybe or no to an invitation. Calendar keeps the answer and tells the organizer. */
function Answer({ meeting }: { meeting: HubMeeting }) {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  const [error, setError] = React.useState<string | null>(null);
  const answer = (response: "accepted" | "tentative" | "declined") =>
    startTransition(async () => {
      setError(null);
      const result = await setRsvpAction(meeting.invitation!.eventId, response).catch(() => null);
      if (result?.ok) router.refresh();
      else setError(result?.message ?? "Your answer wasn't sent. Check your connection.");
    });
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={`Answer the invitation to ${meeting.title}`}>
      <Button size="sm" disabled={pending} onClick={() => answer("accepted")}>Accept</Button>
      <Button size="sm" variant="outline" disabled={pending} onClick={() => answer("tentative")}>Maybe</Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => answer("declined")}>Decline</Button>
      {error ? <p role="alert" className="basis-full text-caption text-danger-700">{error}</p> : null}
    </div>
  );
}

function RowMenu({ meeting }: { meeting: HubMeeting }) {
  const act = React.use(RowActions);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`More for ${meeting.title}`}>
          <MoreHorizontal aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => act("copy", meeting)}>
          <Copy aria-hidden="true" /> Copy the meeting link
        </DropdownMenuItem>
        {meeting.isOrganizer ? (
          <DropdownMenuItem onSelect={() => act("access", meeting)}>
            <ShieldCheck aria-hidden="true" /> Link and access
          </DropdownMenuItem>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function PersonalRoom({ path }: { path: string | null }) {
  const [link, setLink] = React.useState(path);
  const [busy, setBusy] = React.useState(false);
  const [copied, setCopied] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    const response = await fetch("/api/meetings/personal-room", { method: "POST" }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok: boolean; meeting?: { joinPath: string }; message?: string } | null;
    setBusy(false);
    if (data?.ok && data.meeting) setLink(data.meeting.joinPath);
    else setError(data?.message ?? "Your room couldn't be created. Try again.");
  }

  return (
    <section aria-labelledby="personal-room">
      <h2 id="personal-room" className="text-[15px] font-semibold text-foreground">
        Your own room
      </h2>
      <p className="mt-1.5 text-body text-muted-foreground">One link that always leads to you. People wait until you let them in.</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        {link ? (
          <>
            <Link href={link} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <Video aria-hidden="true" /> Open
            </Link>
            <Button variant="outline" size="sm" onClick={() => void copyWhenReady(meetingLink(link.split("/").at(-1)!)).then((problem) => { setCopied(problem === null); setError(problem); })}>
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />} {copied ? "Copied" : "Copy link"}
            </Button>
          </>
        ) : (
          <Button variant="outline" size="sm" onClick={() => void create()} disabled={busy}>
            {busy ? "Creating…" : "Create my room"}
          </Button>
        )}
      </div>
      {error ? (
        <p role="alert" className="mt-2 text-caption text-danger-700">
          {error}
        </p>
      ) : null}
    </section>
  );
}

/* ── Lists ──────────────────────────────────────────────────────────────────── */

function MeetingList({ meetings, empty }: { meetings: HubMeeting[]; empty: React.ReactNode }) {
  const inBrowser = useInBrowser();
  if (meetings.length === 0) return empty;
  // Days depend on the viewer's time zone, which only the browser knows.
  const groups = new Map<string, HubMeeting[]>();
  for (const meeting of meetings) {
    const label = !inBrowser ? "" : meeting.state === "live" ? "Now" : meeting.startUtc ? dayLabel(meeting.startUtc) : "No date";
    groups.set(label, [...(groups.get(label) ?? []), meeting]);
  }
  return (
    <div className="space-y-5 pt-5">
      {[...groups].map(([label, items]) => (
        <section key={label} aria-label={label || undefined}>
          {label ? <h2 className="border-b pb-2.5 text-[15px] font-semibold text-foreground">{label}</h2> : null}
          <ul className="-mx-3 pt-1">
            {items.map((meeting) => (
              <MeetingRow key={meeting.id} meeting={meeting} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function MeetingRow({ meeting, withDay }: { meeting: HubMeeting; withDay?: boolean }) {
  const { outcomes, state } = meeting;
  const details =
    state === "ended"
      ? [
          outcomes.decisions ? plural(outcomes.decisions, "decision") : null,
          outcomes.actions ? `${plural(outcomes.actions, "action")}${outcomes.openActions ? `, ${outcomes.openActions} open` : ""}` : null,
          outcomes.recordings ? plural(outcomes.recordings, "recording") : null,
        ].filter(Boolean)
      : [
          meeting.people.length ? meeting.people.map((person) => person.name).join(", ") : meeting.isOrganizer ? "Nobody invited yet" : `Hosted by ${meeting.organizerName}`,
          meeting.agenda.length ? plural(meeting.agenda.length, "topic") : null,
        ].filter(Boolean);
  return (
    <li className="flex items-center gap-2 rounded-lg px-3 transition-colors focus-within:bg-surface hover:bg-surface">
      <Link href={`/meetings/${meeting.id}`} className="flex min-w-0 flex-1 items-center gap-4 rounded-md py-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
        <span className={cn("shrink-0 text-caption tabular-nums text-muted-foreground", withDay ? "w-24" : "w-16")}>
          {meeting.startUtc ? <LocalTime iso={meeting.startUtc} options={withDay ? DAY : TIME} placeholder="—" /> : "—"}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className={cn("truncate text-body font-medium", state === "cancelled" || state === "missed" ? "text-muted-foreground" : "text-foreground")}>{meeting.title}</span>
            {meeting.recurring ? <Repeat className="size-3.5 shrink-0 text-subtle-foreground" aria-label="Repeats" /> : null}
            {state === "live" ? <Badge variant="live">Live</Badge> : null}
            {state === "cancelled" ? <Badge variant="neutral">Cancelled</Badge> : null}
            {state === "missed" ? <Badge variant="neutral">Not held</Badge> : null}
          </span>
          <span className="block truncate text-caption text-muted-foreground">
            {details.length > 0 ? details.join(" · ") : "Nothing was recorded"}
          </span>
        </span>
      </Link>
      {state === "live" || state === "upcoming" ? (
        <Link href={`/meetings/join/${meeting.id}`} className={buttonVariants({ variant: state === "live" ? "primary" : "ghost", size: "sm" })} aria-label={`Join ${meeting.title}`}>
          Join
        </Link>
      ) : null}
      {state === "live" || state === "upcoming" ? <RowMenu meeting={meeting} /> : null}
    </li>
  );
}

function SeriesList({ series, schedule }: { series: HubSeries[]; schedule: React.ReactNode }) {
  if (series.length === 0) {
    return <EmptyState className="py-16" icon={Repeat} title="No repeating meetings" description="A repeating meeting carries open actions and questions into the next one." actions={schedule} />;
  }
  return (
    <ul className="divide-y">
      {series.map((item) => (
        <li key={item.key} className="py-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="truncate text-subtitle font-semibold text-foreground">{item.title}</h2>
              <p className="text-caption text-muted-foreground">
                {item.rule} · {item.organizerName}
                {item.openActions > 0 ? ` · ${plural(item.openActions, "open action")}` : ""}
              </p>
            </div>
            {item.next ? (
              <Link href={`/meetings/${item.next.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Next: <LocalTime iso={item.next.startUtc} options={{ ...DAY, ...TIME }} />
              </Link>
            ) : (
              <span className="text-caption text-muted-foreground">No more dates</span>
            )}
          </div>
          {item.past.length > 0 ? (
            <ul className="mt-3 flex flex-wrap gap-2">
              {item.past.map((entry) => (
                <li key={entry.id}>
                  <Link href={`/meetings/${entry.id}`} className="block rounded-lg border px-3 py-1.5 text-caption hover:bg-surface">
                    <span className="font-medium text-foreground">{entry.startUtc ? <LocalTime iso={entry.startUtc} options={{ month: "short", day: "numeric" }} /> : "No date"}</span>
                    <span className="block text-muted-foreground">
                      {plural(entry.decisions, "decision")}, {plural(entry.actions, "action")}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/* ── Joining by link ────────────────────────────────────────────────────────── */

function JoinDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const router = useRouter();
  const [text, setText] = React.useState("");
  // A whole link, or just the code at its end.
  const path = pastedJoinPath(text);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Join a meeting</DialogTitle>
          <DialogDescription>Paste the link you were given.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (path) router.push(path);
          }}
        >
          <Input value={text} onChange={(event) => setText(event.target.value)} aria-label="Meeting link" autoFocus />
          <Button type="submit" disabled={!path} className="w-full">
            Continue
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/* ── Time ───────────────────────────────────────────────────────────────────── */

function When({ meeting, withDay }: { meeting: HubMeeting; withDay?: boolean }) {
  if (!meeting.startUtc) return "No date";
  return (
    <>
      <LocalTime iso={meeting.startUtc} options={withDay ? { ...DAY, ...TIME } : TIME} />
      {meeting.endUtc ? (
        <>
          {" – "}
          <LocalTime iso={meeting.endUtc} options={TIME} />
        </>
      ) : null}
    </>
  );
}

function dayLabel(iso: string): string {
  const now = Date.now();
  const days = daysAway(iso, now);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  return showTime(iso, { weekday: "long", month: "long", day: "numeric", ...(displayYear(iso) === displayYear(now) ? {} : { year: "numeric" }) });
}

function untilLabel(minutes: number): string {
  if (minutes < 60) return `in ${minutes} min`;
  if (minutes < 24 * 60) return `in ${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
  const days = Math.round(minutes / (24 * 60));
  return days === 1 ? "in 1 day" : `in ${days} days`;
}

/** The current time, once a minute; null on the server. */
function useMinute(): number | null {
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the clock starts after mount (SSR-safe)
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

const useInBrowser = () =>
  React.useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
