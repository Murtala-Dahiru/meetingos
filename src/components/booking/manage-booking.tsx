"use client";

/** Guest self-service: reschedule or cancel a booking with its manage token. */

import * as React from "react";
import Link from "next/link";
import { CalendarX2, Loader2, CalendarClock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Logo } from "@/components/shared/logo";
import { browserTimeZone, formatInZone, parseDayKey } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";

interface SlotDay {
  dayKey: string;
  slots: { startUtc: string; endUtc: string }[];
}

export interface ManageBookingProps {
  token: string;
  bookingSlug: string | null;
  meetingTypeSlug: string;
  details: {
    meetingTypeName: string;
    status: string;
    startUtc: string;
    durationMinutes: number;
    location: string;
    eventTimeZone: string;
    guestName: string;
    cancelNoticeMinutes: number;
    rescheduleNoticeMinutes: number;
  };
  initialWhen: string;
}

export function ManageBooking({ token, bookingSlug, meetingTypeSlug, details, initialWhen }: ManageBookingProps) {
  const guestTimeZone = React.useMemo(() => browserTimeZone(), []);
  const [nowMs, setNowMs] = React.useState<number | null>(null);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- client-only clock start
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const [mode, setMode] = React.useState<"view" | "reschedule">("view");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = React.useState(false);
  const [days, setDays] = React.useState<SlotDay[]>([]);
  const [selectedDay, setSelectedDay] = React.useState<string | null>(null);
  const [when, setWhen] = React.useState(initialWhen);

  const canReschedule =
    details.status === "confirmed" &&
    nowMs !== null &&
    new Date(details.startUtc).getTime() - details.rescheduleNoticeMinutes * 60_000 > nowMs;
  const canCancel =
    details.status === "confirmed" &&
    nowMs !== null &&
    new Date(details.startUtc).getTime() - details.cancelNoticeMinutes * 60_000 > nowMs;

  async function loadSlots() {
    if (!bookingSlug) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/book/${bookingSlug}/slots?type=${encodeURIComponent(meetingTypeSlug)}`);
      const data = (await response.json()) as { ok: boolean; days?: SlotDay[]; message?: string };
      if (!data.ok) throw new Error(data.message ?? "Could not load availability.");
      setDays(data.days ?? []);
      setSelectedDay(data.days?.find((day) => day.slots.length > 0)?.dayKey ?? null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load availability.");
    } finally {
      setBusy(false);
    }
  }

  async function act(body: Record<string, unknown>) {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch("/api/book/manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = (await response.json()) as {
        ok: boolean;
        message?: string;
        eventStartUtc?: string;
        meetingTypeName?: string;
      };
      if (!data.ok) throw new Error(data.message ?? "Request failed.");
      if (body.action === "cancel") {
        setNotice("Your booking has been cancelled. Your host has been notified.");
      } else {
        setWhen(
          formatInZone(new Date(data.eventStartUtc ?? details.startUtc), details.eventTimeZone, {
            weekday: "long",
            month: "long",
            day: "numeric",
            year: "numeric",
            hour: "numeric",
            minute: "2-digit",
            timeZoneName: "short",
          }),
        );
        setNotice("Your booking has been moved.");
      }
      setMode("view");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Request failed.");
    } finally {
      setBusy(false);
    }
  }

  const selectedDaySlots = days.find((day) => day.dayKey === selectedDay)?.slots ?? [];

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center bg-surface px-4 py-12">
      <Link href="/" className="mb-8" aria-label="MeetingOS home">
        <Logo />
      </Link>
      <div className="w-full max-w-lg rounded-2xl border bg-background p-8 shadow-sm">
        <h1 className="text-lg font-semibold text-foreground">{details.meetingTypeName}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{when}</p>
        <p className="mt-1 text-xs text-subtle-foreground">
          {details.durationMinutes} minutes{details.location ? ` · ${details.location}` : ""}
        </p>
        {details.status === "cancelled" ? (
          <p className="mt-4 rounded-lg border bg-surface p-3 text-sm text-muted-foreground">This booking was cancelled.</p>
        ) : null}
        {notice ? (
          <p className="mt-4 rounded-lg border border-success-200 bg-success-50 p-3 text-sm text-success-700">{notice}</p>
        ) : null}
        {error ? (
          <p className="mt-4 rounded-lg border border-danger-200 bg-danger-50 p-3 text-sm text-danger-700">{error}</p>
        ) : null}

        {mode === "view" ? (
          <div className="mt-6 flex flex-wrap gap-2.5">
            {canReschedule ? (
              <Button
                onClick={() => {
                  setMode("reschedule");
                  void loadSlots();
                }}
                disabled={busy || details.status !== "confirmed"}
              >
                <CalendarClock aria-hidden="true" />
                Reschedule
              </Button>
            ) : null}
            {canCancel ? (
              <Button variant="outline" onClick={() => setCancelOpen(true)} disabled={busy}>
                <CalendarX2 aria-hidden="true" />
                Cancel booking
              </Button>
            ) : null}
            {!canReschedule && !canCancel && details.status === "confirmed" ? (
              <p className="text-sm text-muted-foreground">
                Changes are closed for this booking — contact your host directly.
              </p>
            ) : null}
          </div>
        ) : (
          <div className="mt-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-foreground">Pick a new time</h2>
              <Button variant="ghost" size="sm" onClick={() => setMode("view")}>
                Back
              </Button>
            </div>
            {busy ? (
              <p className="mt-6 flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                Loading availability…
              </p>
            ) : (
              <div className="mt-4 grid gap-4 sm:grid-cols-[180px_1fr]">
                <div className="max-h-64 space-y-1 overflow-y-auto pr-1" role="radiogroup" aria-label="Pick a day">
                  {days.filter((day) => day.slots.length > 0).length === 0 ? (
                    <p className="text-sm text-muted-foreground">No open times.</p>
                  ) : (
                    days
                      .filter((day) => day.slots.length > 0)
                      .map((day) => {
                        const parsed = parseDayKey(day.dayKey);
                        return (
                          <button
                            key={day.dayKey}
                            type="button"
                            role="radio"
                            aria-checked={selectedDay === day.dayKey}
                            onClick={() => setSelectedDay(day.dayKey)}
                            className={cn(
                              "w-full rounded-lg border px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                              selectedDay === day.dayKey
                                ? "border-brand-500 bg-brand-50 font-medium text-brand-700"
                                : "text-foreground hover:bg-surface",
                            )}
                          >
                            {parsed
                              ? formatInZone(new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day, 12)), "UTC", {
                                  weekday: "short",
                                  month: "short",
                                  day: "numeric",
                                })
                              : day.dayKey}
                          </button>
                        );
                      })
                  )}
                </div>
                <div className="max-h-64 overflow-y-auto">
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Pick a time">
                    {selectedDaySlots.map((slot) => (
                      <button
                        key={slot.startUtc}
                        type="button"
                        onClick={() => void act({ action: "reschedule", token, slotStartUtc: slot.startUtc, slotEndUtc: slot.endUtc })}
                        className="rounded-lg border px-3 py-2 text-sm text-foreground transition-colors hover:border-brand-300 hover:bg-brand-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                      >
                        {formatInZone(new Date(slot.startUtc), guestTimeZone, { hour: "numeric", minute: "2-digit" })}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={cancelOpen}
        onOpenChange={setCancelOpen}
        title="Cancel this booking?"
        description={`This cancels your ${details.meetingTypeName}. Your host will be notified.`}
        confirmLabel="Cancel booking"
        tone="danger"
        loading={busy}
        onConfirm={() => {
          setCancelOpen(false);
          void act({ action: "cancel", token });
        }}
      />
    </main>
  );
}
