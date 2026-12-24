"use client";

import { ChevronRight } from "lucide-react";
import type { SuggestedSlot, SuggestTimesResult } from "@/lib/server/calendar/suggest";
import { formatInZone } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";
import { timeRange, type Clock } from "./format";

function People({ people }: { people: SuggestedSlot["people"] }) {
  const known = people.filter((person) => person.state !== "unknown");
  const unknown = people.length - known.length;
  if (people.length === 0) return null;
  return (
    <span className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-caption text-subtle-foreground">
      {known.slice(0, 6).map((person) => (
        <span key={person.emailAddress} className="inline-flex max-w-full items-center gap-1.5">
          <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", person.state === "free" ? "bg-success-600" : "bg-danger-600")} />
          <span className="truncate">
            {person.name}: {person.state}
            {person.localTime ? `, ${person.localTime} there` : ""}
          </span>
        </span>
      ))}
      {unknown > 0 ? (
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="size-1.5 rounded-full border border-border-strong" />
          {unknown === 1 ? `${people.find((person) => person.state === "unknown")!.name} doesn't share availability` : `${unknown} guests don't share availability`}
        </span>
      ) : null}
    </span>
  );
}

/** Open times with the facts behind them. Choosing one never saves anything. */
export function SlotList({ result, clock, onPick }: { result: SuggestTimesResult; clock: Clock; onPick: (slot: SuggestedSlot) => void }) {
  return (
    <div>
      {result.slots.length === 0 ? (
        <p className="py-3 text-body text-muted-foreground">
          {result.timeOff.length ? `No open time found. You're away then: ${result.timeOff.join(", ")}. Try other days.` : "No open time found. Try a shorter meeting or other days."}
        </p>
      ) : (
        <ul className="divide-y">
          {result.slots.map((slot) => (
            <li key={slot.startUtc}>
              <button
                type="button"
                onClick={() => onPick(slot)}
                className="group flex w-full items-start gap-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <span className="text-body font-semibold group-hover:text-brand-700">
                      {formatInZone(new Date(slot.startUtc), clock.zone, { weekday: "short", month: "short", day: "numeric" })}
                    </span>
                    <span className="text-body tabular-nums">{timeRange(slot, clock)}</span>
                  </span>
                  <span className="mt-0.5 block text-caption leading-relaxed text-muted-foreground">{slot.reasons.join(". ")}</span>
                  <People people={slot.people} />
                </span>
                <ChevronRight className="mt-0.5 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t pt-2 text-caption leading-relaxed text-subtle-foreground">{result.note}</p>
      {result.staleCalendars.length ? (
        <p className="mt-1 text-caption leading-relaxed text-warning-700">
          {result.staleCalendars.join(", ")} hasn&apos;t been read recently, so newer events may be missing.
        </p>
      ) : null}
    </div>
  );
}
