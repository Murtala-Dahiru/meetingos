"use client";

import * as React from "react";
import { MapPin, Repeat } from "lucide-react";
import { dayText } from "@/components/calendar/format";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { dayKeyInZone } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";
import { whenLines } from "./booking-flow";
import { useGuestClock } from "./guest-clock";

type Answer = "accepted" | "tentative" | "declined";
const ANSWERS: { value: Answer; label: string; said: string }[] = [
  { value: "accepted", label: "Going", said: "You're going." },
  { value: "tentative", label: "Maybe", said: "You might go." },
  { value: "declined", label: "Not going", said: "You're not going." },
];

export interface Invitation {
  title: string;
  organizerName: string;
  location: string;
  startUtc: string;
  endUtc: string;
  timeZone: string;
  isAllDay: boolean;
  repeats: string | null;
  cancelled: boolean;
}

/** All-day events mean dates where the event is, not where the guest is. */
function allDayText(event: Invitation): string {
  const day = (key: string) => dayText(key, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
  const first = dayKeyInZone(new Date(event.startUtc), event.timeZone);
  const last = dayKeyInZone(new Date(new Date(event.endUtc).getTime() - 1), event.timeZone);
  return first === last ? day(first) : `${day(first)} to ${day(last)}`;
}

export function RsvpForm({ participantId, token, initial, event }: { participantId: string; token: string; initial: Answer | null; event: Invitation }) {
  const { clock } = useGuestClock();
  const [answer, setAnswer] = React.useState(initial);
  const [busy, setBusy] = React.useState<Answer | null>(null);
  const [saved, setSaved] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function respond(value: Answer) {
    setBusy(value);
    setError(null);
    setSaved(false);
    try {
      const response = await fetch(`/api/rsvp/${participantId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ response: value, token }),
      });
      const result = (await response.json()) as { ok: boolean; message?: string };
      if (!result.ok) return setError(result.message ?? "Your answer wasn't saved. Try again.");
      setAnswer(value);
      setSaved(true);
    } catch {
      setError("Your answer wasn't saved. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  const lines = event.isAllDay ? [allDayText(event), "All day"] : clock ? whenLines(event, clock) : null;
  return (
    <div className="p-6 sm:p-10">
      <p className="text-body text-muted-foreground">{event.cancelled ? "Cancelled by" : "Invitation from"} {event.organizerName}</p>
      <h1 className="mt-1 break-words text-title-2 font-semibold text-balance">{event.title}</h1>
      <div className={cn("mt-4 border-l-2 pl-3 text-body", event.cancelled ? "border-border-strong text-muted-foreground line-through" : "border-brand-600")}>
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
      {event.cancelled ? (
        <p className="mt-6 text-body text-muted-foreground">This meeting isn&apos;t happening, so there is nothing to answer.</p>
      ) : (
        <>
          <div className="mt-4 space-y-1.5 text-body [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-subtle-foreground">
            {event.repeats ? (
              <p className="flex gap-2">
                <Repeat aria-hidden="true" /> Repeats {event.repeats}. Your answer counts for every date.
              </p>
            ) : null}
            {event.location ? (
              <p className="flex gap-2">
                <MapPin aria-hidden="true" /> <span className="min-w-0 break-words">{event.location}</span>
              </p>
            ) : null}
          </div>
          <div role="group" aria-label="Will you attend?" className="mt-6 grid grid-cols-3 gap-2 border-t pt-6 sm:flex">
            {ANSWERS.map((option) => (
              <Button
                key={option.value}
                variant={answer === option.value ? "primary" : "outline"}
                aria-pressed={answer === option.value}
                loading={busy === option.value}
                disabled={busy !== null}
                onClick={() => void respond(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
          <p role="status" className={cn("mt-3 min-h-5 text-body", error ? "text-danger-700" : "text-muted-foreground")}>
            {error ??
              (answer
                ? `${ANSWERS.find((item) => item.value === answer)!.said}${saved ? ` ${event.organizerName} can see your answer.` : " You can change this any time before the meeting."}`
                : `${event.organizerName} is waiting for your answer.`)}
          </p>
        </>
      )}
    </div>
  );
}
