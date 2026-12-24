"use client";

import * as React from "react";
import Link from "next/link";
import { PersonTrigger } from "@/components/people/person-popover";
import { ArrowLeft, ChevronRight } from "lucide-react";
import { approveBookingAction, bookingTimesAction, endBookingAction, mailAgainAction, moveBookingAction, noShowAction, retryLinkAction } from "@/app/(app)/calendar/scheduling/actions";
import { TimePicker, type Slot, type SlotDays } from "@/components/booking/time-picker";
import { dayText, timeRange, timeText, zoneName, type Clock } from "@/components/calendar/format";
import { Badge, type BadgeProps } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerBody, DrawerCloseButton, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Field } from "@/components/ui/field";
import { Textarea } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { dayKeyInZone } from "@/lib/calendar/tz";
import type { HostBooking } from "@/lib/server/booking/host";
import { SectionHeader } from "./section-header";
import type { SchedulingData } from "./types";

const dayOf = (iso: string, clock: Clock, long = false) =>
  dayText(dayKeyInZone(new Date(iso), clock.zone), long ? { weekday: "long", month: "long", day: "numeric", year: "numeric" } : { weekday: "short", month: "short", day: "numeric" });

const MAIL_KIND: Record<string, string> = {
  request: "Request received",
  confirm: "Confirmation",
  reschedule: "New time",
  cancel: "Cancellation",
  decline: "Request declined",
  link: "Video link",
  reminder: "Reminder",
  "follow-up": "Follow-up",
  rebook: "Invitation to book again",
};

/** "Sent" is only said when the mail provider accepted the message. */
export function mailState(status: string): { text: string; bad: boolean } {
  switch (status) {
    case "sent":
      return { text: "Sent", bad: false };
    case "sample":
      return { text: "Sample mailbox, not really sent", bad: true };
    case "no-account":
      return { text: "Not sent, no mailbox connected", bad: true };
    case "unconfirmed":
      return { text: "Unclear if it was sent", bad: true };
    case "skipped":
      return { text: "Not needed any more", bad: false };
    case "queued":
      return { text: "Scheduled", bad: false };
    default:
      return { text: "Not sent", bad: true };
  }
}

function badgeOf(booking: HostBooking, now: number): { label: string; variant: BadgeProps["variant"] } | null {
  switch (booking.status) {
    case "pending":
      return { label: "Waiting for you", variant: "warning" };
    case "cancelled":
      return { label: booking.cancelledBy === "guest" ? "Cancelled by guest" : "Cancelled", variant: "neutral" };
    case "declined":
      return { label: "Declined", variant: "neutral" };
    case "expired":
      return { label: "Not answered in time", variant: "neutral" };
    case "no-show":
      return { label: "No-show", variant: "danger" };
    default:
      if (Date.parse(booking.startUtc) <= now && Date.parse(booking.endUtc) > now) return { label: "Now", variant: "live" };
      if (Date.parse(booking.endUtc) > now && booking.video === "failed") return { label: "No video link", variant: "danger" };
      if (Date.parse(booking.endUtc) > now && booking.video === "waiting") return { label: "Video link pending", variant: "warning" };
      return null;
  }
}

/** The time as a value that never differs between server and first render. */
const subscribe = (notify: () => void) => {
  const timer = window.setInterval(notify, 30_000);
  return () => window.clearInterval(timer);
};
const useNow = () => React.useSyncExternalStore(subscribe, () => Math.floor(Date.now() / 30_000) * 30_000, () => 0);

export function BookingsSection({ data, clock, openId, intent }: { data: SchedulingData; clock: Clock; openId: string | null; intent: string | null }) {
  const { requests, upcoming, history, moreHistory } = data.bookings;
  const [selected, setSelected] = React.useState<string | null>(openId);
  const [past, setPast] = React.useState("all");
  const now = useNow();
  const shown = history.filter((item) => past === "all" || (past === "cancelled") === ["cancelled", "declined", "expired"].includes(item.status));
  const booking = [...requests, ...upcoming, ...history].find((item) => item.id === selected);
  const list = (items: HostBooking[]) => (
    <ul className="divide-y border-y">
      {items.map((item) => (
        <Row key={item.id} booking={item} clock={clock} now={now} onOpen={() => setSelected(item.id)} />
      ))}
    </ul>
  );
  const noLinks = !data.types.some((type) => type.status === "live");
  return (
    <div className="space-y-10">
      {requests.length ? (
        <section aria-labelledby="requests-title">
          <SectionHeader id="requests-title" title="Requests" description="These times are held until you answer." />
          {list(requests)}
        </section>
      ) : null}
      <section aria-labelledby="upcoming-title">
        <SectionHeader id="upcoming-title" title="Upcoming" description={`Times are in ${zoneName(clock.zone)} time.`} />
        {upcoming.length ? (
          list(upcoming)
        ) : (
          <div className="border-y py-6 text-body">
            <p>No upcoming bookings.</p>
            <p className="text-muted-foreground">{noLinks ? "Create a booking link so people can choose a time." : "Share a booking link and new bookings show up here."}</p>
          </div>
        )}
      </section>
      {history.length ? (
        <section aria-labelledby="history-title">
          <SectionHeader id="history-title" title="History" description={moreHistory ? "The 50 most recent. Older meetings are in Calendar." : "Past, cancelled and declined bookings."} />
          <SegmentedControl
            className="mb-4"
            aria-label="Show"
            options={[
              { value: "all", label: "All" },
              { value: "held", label: "Past" },
              { value: "cancelled", label: "Cancelled" },
            ]}
            value={past}
            onValueChange={setPast}
          />
          {shown.length ? list(shown) : <p className="border-y py-6 text-body text-muted-foreground">{past === "cancelled" ? "Nothing was cancelled." : "No past meetings yet."}</p>}
        </section>
      ) : null}
      {booking ? <BookingDrawer key={booking.id} booking={booking} clock={clock} now={now} intent={booking.id === openId ? intent : null} onClose={() => setSelected(null)} /> : null}
    </div>
  );
}

function Row({ booking, clock, now, onOpen }: { booking: HostBooking; clock: Clock; now: number; onOpen: () => void }) {
  const badge = badgeOf(booking, now);
  const over = ["cancelled", "declined", "expired"].includes(booking.status);
  return (
    <li>
      <button type="button" onClick={onOpen} className="group flex w-full flex-wrap items-center gap-x-6 gap-y-1 py-3.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 sm:flex-nowrap">
        <span className={over ? "w-full shrink-0 text-body text-muted-foreground line-through sm:w-56" : "w-full shrink-0 text-body sm:w-56"}>
          <span className="font-semibold">{dayOf(booking.startUtc, clock)}</span> <span className="tabular-nums">{timeRange(booking, clock)}</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-body font-medium group-hover:text-brand-700">{booking.guestName}</span>
          <span className="block truncate text-caption text-muted-foreground">{booking.typeName}</span>
        </span>
        {badge ? <Badge variant={badge.variant}>{badge.label}</Badge> : null}
        <ChevronRight className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
      </button>
    </li>
  );
}

type Asking = "decline" | "cancel" | null;

function BookingDrawer({ booking, clock, now, intent, onClose }: { booking: HostBooking; clock: Clock; now: number; intent: string | null; onClose: () => void }) {
  const { toast } = useToast();
  const active = booking.status === "pending" || booking.status === "confirmed";
  const upcoming = Date.parse(booking.startUtc) > now;
  const over = Date.parse(booking.startUtc) <= now;
  const [asking, setAsking] = React.useState<Asking>(intent === "cancel" && active && upcoming ? "cancel" : null);
  const [reason, setReason] = React.useState("");
  const [busy, setBusy] = React.useState<string | null>(null);
  const [days, setDays] = React.useState<SlotDays | null>(null);
  const [moving, setMoving] = React.useState(false);
  const [zone, setZone] = React.useState(clock.zone);
  const [next, setNext] = React.useState<Slot | null>(null);
  const badge = badgeOf(booking, now);
  const id = React.useId();
  const guestClock: Clock = { ...clock, zone: booking.guestTimeZone };

  async function run<T extends object>(name: string, action: () => Promise<({ ok: true } & T) | { ok: false; message: string }>, done: string | null): Promise<boolean> {
    setBusy(name);
    const result = await action().catch(() => ({ ok: false as const, message: "Couldn't reach MeetingOS. Reload to see if anything changed." }));
    setBusy(null);
    if (!result.ok) {
      toast({ title: "That didn't work", description: result.message, variant: "danger" });
      return false;
    }
    const mail = "mail" in result && typeof result.mail === "string" ? result.mail : null;
    // "queued" is on its way; the bell says if it didn't get there.
    const failed = mail !== null && mail !== "sent" && mail !== "queued";
    toast({ title: done ?? (failed ? "Email not sent" : "Email sent"), description: failed ? `${booking.guestName} was not emailed (${mailState(mail).text.toLowerCase()}). Tell them yourself.` : undefined, variant: failed ? "info" : "success" });
    return true;
  }

  const startMove = React.useCallback(async () => {
    setMoving(true);
    setDays(null);
    setNext(null);
    const result = await bookingTimesAction(booking.id).catch(() => null);
    if (result?.ok) return setDays(result.days);
    setMoving(false);
    toast({ title: "Open times couldn't be loaded", description: result?.message, variant: "danger" });
  }, [booking.id, toast]);

  const asked = React.useRef(false);
  React.useEffect(() => {
    if (intent !== "move" || asked.current || !active) return;
    asked.current = true;
    void startMove();
  }, [intent, active, startMove]);

  return (
    <Drawer open onOpenChange={(open) => (open || busy ? undefined : onClose())} className={moving ? "sm:max-w-3xl" : "sm:max-w-lg"}>
      <DrawerHeader className="flex-row items-center justify-between">
        <DrawerTitle>{moving ? "Choose a new time" : booking.typeName}</DrawerTitle>
        <DrawerCloseButton />
      </DrawerHeader>
      <DrawerBody className="space-y-6">
        {moving ? (
          <>
            <Button variant="ghost" size="sm" className="-ml-2" onClick={() => setMoving(false)}>
              <ArrowLeft aria-hidden="true" /> Keep {dayOf(booking.startUtc, clock)}, {timeText(booking.startUtc, clock)}
            </Button>
            <TimePicker days={days} clock={{ ...clock, zone }} onZone={setZone} onPick={setNext} picked={next?.startUtc} />
            {next ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
                <p className="text-body">
                  <span className="font-semibold">{dayOf(next.startUtc, { ...clock, zone })}</span> {timeRange(next, { ...clock, zone })}
                </p>
                <Button
                  loading={busy === "move"}
                  onClick={async () => {
                    // Moving makes a new entry, so this one is closed.
                    if (await run("move", () => moveBookingAction(booking.id, next), "Booking moved")) onClose();
                    else void startMove();
                  }}
                >
                  Move booking
                </Button>
              </div>
            ) : null}
          </>
        ) : (
          <>
            <div>
              {badge ? <Badge variant={badge.variant} className="mb-3">{badge.label}</Badge> : null}
              <p className="text-title-3 font-semibold">{dayOf(booking.startUtc, clock, true)}</p>
              <p className="text-body tabular-nums">{timeRange(booking, clock)}</p>
              {booking.guestTimeZone !== clock.zone ? (
                <p className="text-caption text-muted-foreground">
                  {dayOf(booking.startUtc, guestClock)}, {timeText(booking.startUtc, guestClock)} for {booking.guestName} ({zoneName(booking.guestTimeZone)})
                </p>
              ) : null}
            </div>

            <dl className="space-y-3 border-t pt-5 text-body [&_dd]:min-w-0 [&_dd]:break-words [&_dt]:text-muted-foreground [&>div]:grid [&>div]:grid-cols-[7rem_minmax(0,1fr)] [&>div]:gap-3">
              <div>
                <dt>Guest</dt>
                <dd>
                  <span className="block font-medium">
                    {booking.contactId ? (
                      <PersonTrigger person={booking.contactId} name={booking.guestName} className="underline-offset-4 hover:underline">{booking.guestName}</PersonTrigger>
                    ) : (
                      booking.guestName
                    )}
                  </span>
                  <span className="text-muted-foreground">{booking.guestEmail}</span>
                </dd>
              </div>
              {booking.location ? (
                <div>
                  <dt>Location</dt>
                  <dd>{booking.location}</dd>
                </div>
              ) : null}
              {booking.video !== "none" && active ? (
                <div>
                  <dt>Video</dt>
                  <dd>
                    {booking.joinUrl ? (
                      <a href={booking.joinUrl} target="_blank" rel="noreferrer" className="break-all font-medium text-brand-600 underline-offset-4 hover:underline">
                        {booking.joinUrl}
                      </a>
                    ) : booking.status === "pending" ? (
                      "The link is made when you accept."
                    ) : (
                      <>
                        <span className="block font-medium">There is no link yet</span>
                        <span className="block text-muted-foreground">{booking.videoError ?? "MeetingOS is waiting for it."}</span>
                        {booking.canRetryVideo ? (
                          <Button size="xs" variant="outline" className="mt-2" loading={busy === "link"} onClick={() => void run("link", () => retryLinkAction(booking.eventId), "The video link is ready")}>
                            Try again
                          </Button>
                        ) : null}
                      </>
                    )}
                  </dd>
                </div>
              ) : null}
              {booking.cancelReason ? (
                <div>
                  <dt>Reason</dt>
                  <dd className="whitespace-pre-line">{booking.cancelReason}</dd>
                </div>
              ) : null}
            </dl>

            {booking.answers.length ? (
              <section className="border-t pt-5" aria-labelledby={`${id}-answers`}>
                <h3 id={`${id}-answers`} className="mb-3 text-body font-semibold">
                  Answers
                </h3>
                <dl className="space-y-3 text-body">
                  {booking.answers.map((item, index) => (
                    <div key={index}>
                      <dt className="text-muted-foreground">{item.label}</dt>
                      <dd className="whitespace-pre-line break-words">{item.answer}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            ) : null}

            <div className="flex flex-wrap gap-2 border-t pt-5">
              {booking.status === "pending" && upcoming ? (
                <>
                  <Button loading={busy === "approve"} disabled={busy !== null} onClick={() => void run("approve", () => approveBookingAction(booking.id), "Booking confirmed")}>
                    Accept
                  </Button>
                  <Button variant="outline" disabled={busy !== null} onClick={() => setAsking("decline")}>
                    Decline
                  </Button>
                </>
              ) : null}
              {booking.meetingId ? (
                <Link href={`/meetings/${booking.meetingId}`} className={buttonVariants({ variant: booking.status === "pending" ? "outline" : "primary" })}>
                  {upcoming ? "Prepare" : "Open meeting"}
                </Link>
              ) : null}
              {active ? (
                <Link href={`/calendar?event=${booking.eventId}`} className={buttonVariants({ variant: "outline" })}>
                  Show in Calendar
                </Link>
              ) : null}
              {active && upcoming ? (
                <Button variant="outline" disabled={busy !== null} onClick={() => void startMove()}>
                  Move
                </Button>
              ) : null}
              {booking.status === "confirmed" && upcoming ? (
                <Button variant="ghost" disabled={busy !== null} onClick={() => setAsking("cancel")}>
                  Cancel booking
                </Button>
              ) : null}
              {booking.status === "confirmed" && over ? (
                <Button variant="outline" loading={busy === "no-show"} onClick={() => void run("no-show", () => noShowAction(booking.id, true), "Marked as no-show")}>
                  Guest didn&apos;t come
                </Button>
              ) : null}
              {booking.status === "no-show" ? (
                <>
                  <Button variant="outline" loading={busy === "rebook"} disabled={busy !== null} onClick={() => void run("rebook", () => mailAgainAction(booking.id, "rebook"), null)}>
                    Invite to book again
                  </Button>
                  <Button variant="ghost" loading={busy === "undo"} disabled={busy !== null} onClick={() => void run("undo", () => noShowAction(booking.id, false), "No-show removed")}>
                    They did come
                  </Button>
                </>
              ) : null}
            </div>

            {booking.messages.length ? (
              <section className="border-t pt-5" aria-labelledby={`${id}-mail`}>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 id={`${id}-mail`} className="text-body font-semibold">
                    Email to the guest
                  </h3>
                  {booking.status === "confirmed" && upcoming ? (
                    <Button size="xs" variant="outline" loading={busy === "mail"} onClick={() => void run("mail", () => mailAgainAction(booking.id, "confirm"), null)}>
                      Send details again
                    </Button>
                  ) : null}
                </div>
                <ul className="divide-y text-body">
                  {booking.messages.map((message) => {
                    const state = mailState(message.status);
                    const at = message.sentAt ?? message.dueAt;
                    return (
                      <li key={message.id} className="flex items-baseline justify-between gap-4 py-2">
                        <span>{MAIL_KIND[message.kind] ?? message.kind}</span>
                        <span className={state.bad ? "text-right text-caption text-danger-700" : "text-right text-caption text-muted-foreground"}>
                          {state.text}
                          {message.status === "sent" || message.status === "queued" ? `, ${dayOf(at, clock)} ${timeText(at, clock)}` : ""}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ) : null}
          </>
        )}
      </DrawerBody>

      <Dialog open={asking !== null} onOpenChange={(open) => (open || busy ? undefined : setAsking(null))}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{asking === "decline" ? "Decline this request?" : "Cancel this booking?"}</DialogTitle>
            <DialogDescription>{booking.guestName} gets an email, and the time becomes free again.</DialogDescription>
          </DialogHeader>
          <Field label="Reason" htmlFor={`${id}-reason`} description="Included in the email." optional>
            <Textarea value={reason} maxLength={500} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <DialogFooter>
            <Button variant="outline" disabled={busy !== null} onClick={() => setAsking(null)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              loading={busy === "end"}
              onClick={async () => {
                const mode = asking === "decline" ? "decline" : "cancel";
                if (await run("end", () => endBookingAction(booking.id, mode, reason), mode === "decline" ? "Request declined" : "Booking cancelled")) setAsking(null);
              }}
            >
              {asking === "decline" ? "Decline" : "Cancel booking"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Drawer>
  );
}
