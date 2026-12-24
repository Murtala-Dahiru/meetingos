"use client";

import * as React from "react";
import { ArrowLeft, Download, MapPin, Video } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import { whenLines } from "./booking-flow";
import { useGuestClock } from "./guest-clock";
import { TimePicker, type Slot, type SlotDays } from "./time-picker";

export interface ManagedBooking {
  name: string;
  organizerName: string;
  cancelled: boolean;
  /** The host still has to accept it. */
  pending: boolean;
  /** What a booking that isn't happening is called. */
  ending: string;
  bookAgainUrl: string | null;
  linkPending: boolean;
  startUtc: string;
  endUtc: string;
  location: string;
  joinUrl: string | null;
  icsUrl: string;
  canReschedule: boolean;
  canCancel: boolean;
  cancelNoticeMinutes: number;
  rescheduleNoticeMinutes: number;
}

type Reply = { ok: true; days?: SlotDays; data?: { guestEmailStatus: string } } | { ok: false; message: string };

async function send(body: object): Promise<Reply> {
  try {
    const response = await fetch("/api/book/manage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return (await response.json()) as Reply;
  } catch {
    return { ok: false, message: "We couldn't reach the server. Check your connection and reload this page to see if anything changed." };
  }
}

/** Minute-by-minute time without rendering a server guess first. */
const subscribeMinute = (notify: () => void) => {
  const timer = window.setInterval(notify, 20_000);
  return () => window.clearInterval(timer);
};
const currentMinute = () => Math.floor(Date.now() / 60_000);

export function ManageBooking({ token, booking }: { token: string; booking: ManagedBooking }) {
  const { clock, setZone } = useGuestClock();
  const minute = React.useSyncExternalStore(subscribeMinute, currentMinute, () => null);
  const [time, setTime] = React.useState<Slot>({ startUtc: booking.startUtc, endUtc: booking.endUtc });
  const [cancelled, setCancelled] = React.useState(booking.cancelled);
  const [moving, setMoving] = React.useState(false);
  const [days, setDays] = React.useState<SlotDays | null>(null);
  const [next, setNext] = React.useState<Slot | null>(null);
  const [confirmCancel, setConfirmCancel] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<{ tone: "good" | "bad"; text: string } | null>(null);

  const minutesLeft = minute === null ? null : new Date(time.startUtc).getTime() / 60_000 - minute;
  const started = minutesLeft !== null && minutesLeft <= 0;
  const open = !cancelled && minutesLeft !== null && !started;
  const canMove = open && booking.canReschedule && minutesLeft >= booking.rescheduleNoticeMinutes;
  const canCancel = open && booking.canCancel && minutesLeft >= booking.cancelNoticeMinutes;

  async function loadTimes() {
    setDays(null);
    const result = await send({ action: "slots", token });
    // The time they already have is not a new time.
    if (result.ok) setDays((result.days ?? []).map((day) => ({ ...day, slots: day.slots.filter((slot) => slot.startUtc !== time.startUtc) })));
    else {
      setMoving(false);
      setNotice({ tone: "bad", text: result.message });
    }
  }

  const mailed = (result: Reply) => (result.ok && result.data?.guestEmailStatus === "sent" ? " We've emailed you the update." : "");

  async function move() {
    if (!next) return;
    setBusy(true);
    const result = await send({ action: "reschedule", token, slotStartUtc: next.startUtc, slotEndUtc: next.endUtc, timeZone: clock?.zone });
    setBusy(false);
    setNext(null);
    if (result.ok) {
      setTime(next);
      setMoving(false);
      setNotice({ tone: "good", text: `${booking.pending ? "Your request has a new time." : "Your booking has a new time."}${mailed(result)}` });
    } else {
      setNotice({ tone: "bad", text: result.message });
      void loadTimes();
    }
  }

  async function cancel() {
    setBusy(true);
    const result = await send({ action: "cancel", token });
    setBusy(false);
    setConfirmCancel(false);
    if (result.ok) {
      setCancelled(true);
      setNotice({ tone: "good", text: `Your booking is cancelled and ${booking.organizerName} has been told.${mailed(result)}` });
    } else setNotice({ tone: "bad", text: result.message });
  }

  const lines = clock ? whenLines(time, clock) : null;
  return (
    <div className="p-6 sm:p-10">
      <p className="text-body text-muted-foreground">{cancelled ? booking.ending : started ? "Past booking" : booking.pending ? `Waiting for ${booking.organizerName} to confirm` : "Your booking"}</p>
      <h1 className="mt-1 text-title-2 font-semibold text-balance">
        {booking.name} with {booking.organizerName}
      </h1>
      <div className={cn("mt-4 border-l-2 pl-3 text-body", cancelled ? "border-border-strong text-muted-foreground line-through" : "border-brand-600")}>
        {lines ? (
          <>
            <p className="font-semibold">{lines[0]}</p>
            <p>{lines[1]}</p>
          </>
        ) : (
          <>
            <Skeleton className="h-5 w-56" />
            <Skeleton className="mt-1 h-5 w-44" />
          </>
        )}
      </div>
      {!cancelled && (booking.location || booking.joinUrl) ? (
        <div className="mt-4 space-y-1.5 text-body [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-subtle-foreground">
          {booking.location ? (
            <p className="flex gap-2">
              <MapPin aria-hidden="true" /> <span className="min-w-0 break-words">{booking.location}</span>
            </p>
          ) : null}
          {booking.joinUrl ? (
            <p className="flex gap-2">
              <Video aria-hidden="true" />
              <a href={booking.joinUrl} rel="noreferrer" className="min-w-0 break-all font-medium text-brand-600 underline-offset-4 hover:underline">
                {booking.joinUrl}
              </a>
            </p>
          ) : null}
        </div>
      ) : null}

      {booking.linkPending && open ? <p className="mt-4 text-body text-muted-foreground">The video link isn&apos;t ready yet. Reload this page closer to the meeting.</p> : null}

      <div role="status">
        {notice ? (
          <p
            className={cn(
              "mt-5 rounded-lg border px-3 py-2.5 text-body",
              notice.tone === "good" ? "border-success-200 bg-success-50 text-success-700" : "border-warning-200 bg-warning-50 text-warning-700",
            )}
          >
            {notice.text}
          </p>
        ) : null}
      </div>

      {moving ? (
        <section className="mt-6 border-t pt-6" aria-label="New time">
          <div className="mb-5 flex items-center gap-2">
            <Button variant="ghost" size="icon-sm" className="-ml-2" aria-label="Keep the current time" onClick={() => setMoving(false)}>
              <ArrowLeft aria-hidden="true" />
            </Button>
            <h2 className="text-title-3 font-semibold">Choose a new time</h2>
          </div>
          <TimePicker days={days} clock={clock} onZone={setZone} onPick={setNext} picked={next?.startUtc} />
        </section>
      ) : open ? (
        <div className="mt-6 flex flex-wrap items-center gap-2">
          {canMove ? (
            <Button
              onClick={() => {
                setNotice(null);
                setMoving(true);
                void loadTimes();
              }}
            >
              Reschedule
            </Button>
          ) : null}
          {booking.pending ? null : (
            <a href={booking.icsUrl} className={buttonVariants({ variant: "outline" })}>
              <Download aria-hidden="true" /> Add to calendar
            </a>
          )}
          {canCancel ? (
            <Button variant="ghost" onClick={() => setConfirmCancel(true)}>
              Cancel booking
            </Button>
          ) : null}
          {canMove && canCancel ? null : (
            <p className="w-full text-caption text-muted-foreground">
              {canMove ? "To cancel" : canCancel ? "To reschedule" : "To change this booking"}, contact {booking.organizerName} directly.
            </p>
          )}
        </div>
      ) : cancelled && booking.bookAgainUrl ? (
        <a href={booking.bookAgainUrl} className={cn(buttonVariants({ variant: "primary" }), "mt-6")}>
          Choose another time
        </a>
      ) : null}

      <ConfirmDialog
        open={next !== null}
        onOpenChange={(value) => (value ? undefined : setNext(null))}
        title="Move your booking?"
        description={next && clock ? `New time: ${whenLines(next, clock).join(", ")}. ${booking.organizerName} will be told.` : ""}
        confirmLabel="Move booking"
        cancelLabel="Back"
        loading={busy}
        onConfirm={() => void move()}
      />
      <ConfirmDialog
        open={confirmCancel}
        onOpenChange={setConfirmCancel}
        title="Cancel this booking?"
        description={`${booking.organizerName} will be told and the time becomes free for others.`}
        confirmLabel="Cancel booking"
        cancelLabel="Keep it"
        tone="danger"
        loading={busy}
        onConfirm={() => void cancel()}
      />
    </div>
  );
}
