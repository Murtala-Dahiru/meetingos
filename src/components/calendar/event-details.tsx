"use client";

import * as React from "react";
import Link from "next/link";
import { AlertTriangle, ArrowUpRight, Bell, CalendarDays, Clock3, Copy, ExternalLink, FileText, MapPin, MessageSquare, MoreHorizontal, PencilLine, Repeat, Sparkles, Trash2, Video, XCircle } from "lucide-react";
import { prepSummaryAction } from "@/app/(app)/calendar/actions";
import { PersonTrigger } from "@/components/people/person-popover";
import { Avatar } from "@/components/ui/avatar";
import { MeetingTalkButtons } from "@/components/communicate/meeting-talk";
import { Button, buttonVariants } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerCloseButton, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { eventDays } from "@/lib/calendar/layout";
import { MEETING_KIND_LABELS, RSVP_LABELS, VIDEO_PROVIDER_LABELS, type CalendarEventView, type RsvpState } from "@/lib/calendar/model";
import { formatInZone, shiftDayKey } from "@/lib/calendar/tz";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { reminderText, repeatText } from "./event-form";
import { colorStyle, dayText, durationText, minutesOf, needsReply, timeRange, zoneName, type Clock } from "./format";

const RSVP_DOT: Record<RsvpState, string> = {
  accepted: "bg-success-600",
  declined: "bg-danger-600",
  tentative: "bg-warning-500",
  pending: "border border-border-strong",
  unknown: "border border-border-strong",
};
const INVITE_TEXT = { none: "Not invited yet", queued: "Invitation waiting", sent: "Invitation sent", failed: "Invitation not sent" } as const;

/** Where the event is held online, if that place really exists. */
export function joinLink(event: CalendarEventView, nativeVideo: boolean): { href: string; internal: boolean } | null {
  if (event.status === "cancelled") return null;
  if (event.videoProvider === "meetingos") {
    return nativeVideo && event.meetingRecordId ? { href: `/meetings/join/${event.meetingRecordId}`, internal: true } : null;
  }
  return event.videoUrl ? { href: event.videoUrl, internal: false } : null;
}

export function EventDetails({
  event,
  clock,
  nativeVideo,
  busy,
  onClose,
  onEdit,
  onEnd,
  onDuplicate,
  onReply,
  onInvite,
  onConfirm,
  onResolveSync,
}: {
  event: CalendarEventView;
  clock: Clock;
  nativeVideo: boolean;
  busy: string | null;
  onClose: () => void;
  onEdit: () => void;
  onEnd: (mode: "cancel" | "delete") => void;
  onDuplicate: () => void;
  onReply: (response: "accepted" | "declined" | "tentative") => void;
  onInvite: () => void;
  onConfirm: () => void;
  onResolveSync: (choice: "retry" | "dismiss") => void;
}) {
  const guests = event.participants.filter((person) => person.role !== "organizer");
  const uninvited = guests.filter((person) => person.inviteStatus === "none" || person.inviteStatus === "failed");
  const join = joinLink(event, nativeVideo);
  const [firstDay, lastDay] = (() => {
    const { startKey, endKey } = eventDays(event, clock.zone);
    return [startKey, shiftDayKey(endKey, -1)];
  })();
  const kind = event.meetingKind !== "other" && event.meetingKind !== "custom" ? MEETING_KIND_LABELS[event.meetingKind] : null;
  const isGuest = event.access === "guest";
  const outsideZone = !event.isAllDay && event.timeZone !== clock.zone;

  return (
    <Drawer open onOpenChange={(open) => (!open ? onClose() : undefined)} className="sm:max-w-[26rem]">
      <div className="border-b px-5 pb-4 pt-4" style={colorStyle(event.colorToken)}>
        <div className="flex items-center justify-between gap-2">
          <p className="flex min-w-0 items-center gap-2 text-caption text-muted-foreground">
            <span aria-hidden="true" className="h-3.5 w-1 shrink-0 rounded-full bg-[var(--c)]" />
            <span className="truncate">
              {[isGuest ? "Invitation" : (event.calendarName ?? "MeetingOS"), kind, event.bookingId ? "Booked by guest" : null, event.isDevelopment ? "Sample data" : null].filter(Boolean).join(", ")}
            </span>
          </p>
          <div className="flex shrink-0 items-center gap-0.5">
            {event.canEdit ? (
              <>
                <Button variant="ghost" size="icon-sm" aria-label="Edit event" onClick={onEdit}>
                  <PencilLine aria-hidden="true" />
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="ghost" size="icon-sm" aria-label="More actions">
                      <MoreHorizontal aria-hidden="true" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onSelect={onDuplicate}>
                      <Copy aria-hidden="true" /> Duplicate to next week
                    </DropdownMenuItem>
                    <DropdownMenuSeparator />
                    {guests.length ? (
                      <DropdownMenuItem variant="destructive" onSelect={() => onEnd("cancel")}>
                        <XCircle aria-hidden="true" /> Cancel event
                      </DropdownMenuItem>
                    ) : null}
                    <DropdownMenuItem variant="destructive" onSelect={() => onEnd("delete")}>
                      <Trash2 aria-hidden="true" /> Delete event
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </>
            ) : null}
            <DrawerCloseButton />
          </div>
        </div>
        <DrawerTitle className="mt-2 break-words text-title-3 font-semibold">{event.title}</DrawerTitle>
        <DrawerDescription asChild>
          <div className="mt-1.5 text-body text-foreground">
            <p>
              {dayText(firstDay, { weekday: "long", month: "long", day: "numeric" })}
              {lastDay !== firstDay ? ` to ${dayText(lastDay, { weekday: "short", month: "short", day: "numeric" })}` : ""}
            </p>
            <p className="tabular-nums text-muted-foreground">
              {event.isAllDay ? "All day" : `${timeRange(event, clock)}, ${durationText(minutesOf(event))}`}
              {outsideZone ? <span className="block text-caption">{`${timeRange(event, { ...clock, zone: event.timeZone })} in ${zoneName(event.timeZone)}`}</span> : null}
            </p>
          </div>
        </DrawerDescription>
        {event.status === "cancelled" ? <p className="mt-2 text-body font-medium text-danger-700">This event was cancelled.</p> : null}
        {join || event.meetingRecordId ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {join?.internal ? (
              <Link href={join.href} className={buttonVariants({ size: "sm" })}>
                <Video aria-hidden="true" /> Join meeting
              </Link>
            ) : join ? (
              <a href={join.href} target="_blank" rel="noreferrer" className={buttonVariants({ size: "sm" })}>
                <Video aria-hidden="true" /> Join meeting
              </a>
            ) : null}
            {event.meetingRecordId && !isGuest ? (
              <Link href={`/meetings/${event.meetingRecordId}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Open workspace <ArrowUpRight aria-hidden="true" />
              </Link>
            ) : null}
            {event.meetingRecordId && !isGuest ? <MeetingTalkButtons key={event.meetingRecordId} meetingId={event.meetingRecordId} title={event.title} /> : null}
          </div>
        ) : null}
      </div>

      <DrawerBody className="space-y-5 [&>dl:empty+section]:border-t-0 [&>dl:empty+section]:pt-0">
        {event.sync && event.sync.state !== "synced" ? (
          <div role="status" className="rounded-lg border border-warning-200 bg-warning-50 p-3 text-body">
            <p className="flex items-center gap-2 font-medium text-warning-700">
              <AlertTriangle className="size-4" aria-hidden="true" />
              {event.sync.state === "pending" ? "Not in the connected calendar yet" : event.sync.state === "conflict" ? "Changed in two places" : "The connected calendar refused this change"}
            </p>
            {event.sync.message ? <p className="mt-1 text-caption text-muted-foreground">{event.sync.message}</p> : null}
            <div className="mt-2 flex gap-2">
              <Button size="xs" variant="outline" loading={busy === "sync"} onClick={() => onResolveSync("retry")}>
                {event.sync.state === "conflict" ? "Use the version here" : "Try again"}
              </Button>
              {event.sync.state === "conflict" ? (
                <Button size="xs" variant="ghost" onClick={() => onResolveSync("dismiss")}>
                  Keep theirs
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {event.status === "tentative" && event.source === "booking" ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border-strong p-3">
            <p className="text-body text-muted-foreground">Someone asked for this time.</p>
            <Link href={`${routes.settings.scheduling}?tab=bookings`} className="text-body font-medium text-brand-700 hover:underline">
              Answer
            </Link>
          </div>
        ) : event.status === "tentative" && event.canEdit ? (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-border-strong p-3">
            <p className="text-body text-muted-foreground">Draft. Only you can see it.</p>
            <Button size="xs" loading={busy === "confirm"} onClick={onConfirm}>
              Confirm
            </Button>
          </div>
        ) : null}

        {isGuest && event.myRsvp ? (
          <section aria-label="Your reply">
            <h3 className="text-body font-medium">{needsReply(event) ? `${event.organizerName ?? "The organizer"} is waiting for your reply` : "Your reply"}</h3>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {(["accepted", "tentative", "declined"] as const).map((response) => (
                <Button key={response} size="sm" variant={event.myRsvp === response ? "primary" : "outline"} aria-pressed={event.myRsvp === response} loading={busy === response} disabled={busy !== null} onClick={() => onReply(response)}>
                  {RSVP_LABELS[response]}
                </Button>
              ))}
            </div>
          </section>
        ) : null}

        <dl className="space-y-2.5 text-body empty:hidden [&_dt]:mt-0.5 [&_svg]:size-4 [&_svg]:text-subtle-foreground">
          {event.location ? <Fact icon={<MapPin />} label="Location">{event.location}</Fact> : null}
          {event.videoProvider !== "none" || event.videoUrl ? (
            <Fact icon={<Video />} label="Video">
              {event.videoProvider !== "none" ? VIDEO_PROVIDER_LABELS[event.videoProvider] : "Video link"}
              {!join && event.status !== "cancelled" ? <span className="block text-caption text-muted-foreground">{event.videoProvider === "meetingos" ? "Video rooms aren't available on this server" : "The link hasn't arrived yet"}</span> : null}
            </Fact>
          ) : null}
          {event.isRecurring ? (
            <Fact icon={<Repeat />} label="Repeats">
              {event.recurrence ? repeatText(event.recurrence, firstDay) : "Part of a series in the connected calendar"}
              {event.isException ? <span className="block text-caption text-muted-foreground">This date was changed on its own</span> : null}
            </Fact>
          ) : null}
          {event.reminders.length ? <Fact icon={<Bell />} label="Reminders">{event.reminders.map((item) => reminderText(item.kind === "at-start" ? 0 : (item.minutesBefore ?? 0))).join(", ")}</Fact> : null}
          {isGuest && event.organizerName ? <Fact icon={<CalendarDays />} label="Organizer">Organized by {event.organizerName}</Fact> : null}
          {event.showAs === "free" || event.visibility === "private" ? <Fact icon={<Clock3 />} label="Availability">{[event.showAs === "free" ? "Shown as free" : null, event.visibility === "private" ? "Private" : null].filter(Boolean).join(", ")}</Fact> : null}
          {event.conversationId ? (
            <Fact icon={<MessageSquare />} label="Conversation">
              <Link href={`/inbox?conversation=${event.conversationId}`} className="inline-flex max-w-full items-center gap-1 font-medium text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                <span className="truncate">{event.conversationSubject || "Open the conversation"}</span>
                <ExternalLink className="!size-3.5 shrink-0" aria-hidden="true" />
              </Link>
            </Fact>
          ) : null}
        </dl>

        {guests.length ? (
          <section aria-label="Guests" className="border-t pt-4">
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-body font-medium">
                {guests.length} guest{guests.length === 1 ? "" : "s"}
                <span className="font-normal text-muted-foreground">, {guests.filter((person) => person.rsvp === "accepted").length} going</span>
              </h3>
              {event.canEdit && uninvited.length && !event.bookingId ? (
                <Button size="xs" variant="outline" loading={busy === "invite"} onClick={onInvite}>
                  {uninvited.some((person) => person.inviteStatus === "failed") ? "Send again" : "Send invitations"}
                </Button>
              ) : null}
            </div>
            <ul className="mt-2 space-y-2">
              {guests.map((person) => (
                <li key={person.emailAddress} className="flex items-center gap-2.5">
                  <PersonTrigger person={person.emailAddress} name={person.name} tabIndex={-1} className="shrink-0 rounded-full"><Avatar name={person.name} size="sm" /></PersonTrigger>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">
                      <PersonTrigger person={person.emailAddress} name={person.name} className="max-w-full truncate align-bottom underline-offset-4 hover:underline">{person.name}</PersonTrigger>
                      {person.role === "optional" ? <span className="font-normal text-subtle-foreground"> (optional)</span> : null}
                    </span>
                    <span className={cn("block truncate text-caption", person.inviteStatus === "failed" ? "text-danger-700" : "text-subtle-foreground")}>
                      {event.canEdit && !event.bookingId && person.rsvp !== "accepted" && person.rsvp !== "declined" ? INVITE_TEXT[person.inviteStatus] : person.emailAddress}
                    </span>
                  </span>
                  {(person.rsvp === "pending" || person.rsvp === "unknown") && uninvited.includes(person) && !event.bookingId ? null : (
                    <span className="inline-flex shrink-0 items-center gap-1.5 text-caption text-muted-foreground">
                      <span aria-hidden="true" className={cn("size-1.5 rounded-full", RSVP_DOT[person.rsvp])} />
                      {RSVP_LABELS[person.rsvp]}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {event.description ? (
          <section aria-label="Notes" className="border-t pt-4">
            <h3 className="text-body font-medium">Notes</h3>
            <p className="mt-1.5 whitespace-pre-wrap break-words text-body leading-relaxed text-muted-foreground">{event.description}</p>
          </section>
        ) : null}

        {event.agenda.length ? (
          <section aria-label="Agenda" className="border-t pt-4">
            <h3 className="text-body font-medium">Agenda</h3>
            <ol className="mt-1.5 list-decimal space-y-1 pl-5 text-body text-muted-foreground marker:text-subtle-foreground">
              {event.agenda.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ol>
          </section>
        ) : null}

        {!isGuest ? <Preparation eventId={event.id} /> : null}
      </DrawerBody>
    </Drawer>
  );
}

function Fact({ icon, label, children }: { icon: React.ReactNode; label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <dt>
        <span aria-hidden="true">{icon}</span>
        <span className="sr-only">{label}</span>
      </dt>
      <dd className="min-w-0 flex-1 break-words">{children}</dd>
    </div>
  );
}

type Prep = Extract<Awaited<ReturnType<typeof prepSummaryAction>>, { ok: true }>;

/** What the workspace already knows about this meeting. */
function Preparation({ eventId }: { eventId: string }) {
  const [state, setState] = React.useState<"idle" | "loading" | "error" | Prep>("idle");
  async function load() {
    setState("loading");
    const result = await prepSummaryAction(eventId).catch(() => null);
    setState(result?.ok ? result : "error");
  }
  return (
    <section aria-label="Preparation" className="border-t pt-4">
      {typeof state === "string" ? (
        <div className="flex items-center justify-between gap-3">
          <p className="text-body text-muted-foreground">
            {state === "error" ? "Couldn't gather the background." : "Earlier meetings, open follow-ups and the linked conversation."}
          </p>
          <Button size="xs" variant="outline" loading={state === "loading"} onClick={() => void load()}>
            {state === "loading" ? null : <Sparkles aria-hidden="true" />} Prepare
          </Button>
        </div>
      ) : (
        <>
          <h3 className="flex items-center gap-2 text-body font-medium">
            <FileText className="size-4 text-subtle-foreground" aria-hidden="true" /> Preparation
          </h3>
          {state.summary ? <p className="mt-1.5 text-body leading-relaxed text-muted-foreground">{state.summary}</p> : null}
          {state.sections.length === 0 ? <p className="mt-1.5 text-body text-muted-foreground">Nothing on record about this meeting or its guests yet.</p> : null}
          {state.sections.map((section) => (
            <div key={section.label} className="mt-3">
              <h4 className="text-caption font-medium text-subtle-foreground">{section.label}</h4>
              <ul className="mt-1 space-y-1 text-body text-muted-foreground">
                {section.lines.map((line, index) => (
                  <li key={index}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

export const spokenDate = (event: CalendarEventView, clock: Clock) =>
  formatInZone(new Date(event.startUtc), event.isAllDay ? event.timeZone : clock.zone, { weekday: "short", month: "short", day: "numeric" });
