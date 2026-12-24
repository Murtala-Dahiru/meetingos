"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, Globe2 } from "lucide-react";
import { dayText, timeText, type Clock } from "@/components/calendar/format";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Skeleton } from "@/components/ui/skeleton";
import { addMonths, monthDays } from "@/lib/calendar/layout";
import { dayKeyInZone, listTimeZones, offsetLabel } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";

export interface Slot {
  startUtc: string;
  endUtc: string;
}
export type SlotDays = { dayKey: string; slots: Slot[] }[];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Month and open times. Days are grouped in the guest's zone, not the
 * organizer's: 11 pm in Los Angeles is tomorrow for someone in Lagos.
 */
export function TimePicker({
  days,
  clock,
  onZone,
  onPick,
  picked,
}: {
  /** Null while loading. */
  days: SlotDays | null;
  clock: Clock | null;
  onZone: (zone: string) => void;
  onPick: (slot: Slot) => void;
  picked?: string;
}) {
  const id = React.useId();
  const [chosenDay, setChosenDay] = React.useState<string | null>(null);
  const [chosenMonth, setChosenMonth] = React.useState<string | null>(null);

  const byDay = React.useMemo(() => {
    const map = new Map<string, Slot[]>();
    if (!days || !clock) return map;
    for (const slot of days.flatMap((day) => day.slots)) {
      const key = dayKeyInZone(new Date(slot.startUtc), clock.zone);
      const list = map.get(key);
      if (list) list.push(slot);
      else map.set(key, [slot]);
    }
    return map;
  }, [days, clock]);

  const zones = React.useMemo(() => {
    const now = new Date();
    const all = new Set([...(clock ? [clock.zone] : []), ...listTimeZones()]);
    return [...all].map((zone) => ({ value: zone, label: `${zone.replace(/_/g, " ")} (${offsetLabel(zone, now)})` }));
  }, [clock]);

  const open = [...byDay.keys()].sort();
  const day = chosenDay && byDay.has(chosenDay) ? chosenDay : (open.find((key) => chosenMonth && key.startsWith(chosenMonth.slice(0, 7))) ?? open[0]);
  const month = chosenMonth ?? day ?? null;
  const loading = days === null || clock === null;

  if (loading) {
    return (
      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_12rem]" role="status" aria-label="Loading open times">
        <div className="grid grid-cols-7 gap-1">
          {Array.from({ length: 35 }, (_, index) => (
            <Skeleton key={index} className="mx-auto size-10 rounded-full" />
          ))}
        </div>
        <div className="space-y-2">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-10 rounded-lg" />
          ))}
        </div>
      </div>
    );
  }

  const inMonth = (key: string) => key.slice(0, 7) === month?.slice(0, 7);
  const slots = day && month && inMonth(day) ? (byDay.get(day) ?? []) : [];

  return (
    <div>
      {!day || !month ? (
        <p className="py-8 text-body text-muted-foreground">There are no open times right now. Please check again later or contact your host.</p>
      ) : (
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,1fr)_12rem]">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-subtitle font-semibold" aria-live="polite">
                {dayText(month, { month: "long", year: "numeric" })}
              </h3>
              <div className="flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Previous month"
                  disabled={open[0]!.slice(0, 7) >= month.slice(0, 7)}
                  onClick={() => setChosenMonth(`${addMonths(month, -1).slice(0, 7)}-01`)}
                >
                  <ChevronLeft aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Next month"
                  disabled={open.at(-1)!.slice(0, 7) <= month.slice(0, 7)}
                  onClick={() => setChosenMonth(`${addMonths(month, 1).slice(0, 7)}-01`)}
                >
                  <ChevronRight aria-hidden="true" />
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-7 gap-y-1 text-center">
              {WEEKDAYS.map((name) => (
                <span key={name} aria-hidden="true" className="pb-1 text-caption text-subtle-foreground">
                  {name}
                </span>
              ))}
              {monthDays(month, 1).map((key) => {
                if (!inMonth(key)) return <span key={key} aria-hidden="true" />;
                const count = byDay.get(key)?.length ?? 0;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={count === 0}
                    aria-pressed={key === day}
                    aria-label={`${dayText(key, { weekday: "long", month: "long", day: "numeric" })}, ${count === 0 ? "no open times" : `${count} open`}`}
                    onClick={() => {
                      setChosenMonth(key);
                      setChosenDay(key);
                    }}
                    className={cn(
                      "mx-auto flex size-10 items-center justify-center rounded-full text-body tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                      count === 0
                        ? "text-subtle-foreground/60"
                        : key === day
                          ? "bg-ink font-semibold text-ink-foreground"
                          : "bg-brand-50 font-semibold text-brand-700 hover:bg-brand-100",
                    )}
                  >
                    {Number(key.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h3 id={`${id}-times`} className="mb-3 flex h-8 items-center text-body font-semibold">
              {slots.length ? dayText(day, { weekday: "long", month: "short", day: "numeric" }) : "No open times"}
            </h3>
            {slots.length ? (
              <ul aria-labelledby={`${id}-times`} className="grid max-h-[22rem] grid-cols-2 gap-2 overflow-y-auto p-0.5 sm:max-lg:grid-cols-3 lg:grid-cols-1">
                {slots.map((slot) => (
                  <li key={slot.startUtc}>
                    <button
                      type="button"
                      onClick={() => onPick(slot)}
                      aria-current={slot.startUtc === picked ? "true" : undefined}
                      className={cn(
                        "h-10 w-full rounded-lg border border-border-strong text-body font-medium tabular-nums transition-colors hover:border-brand-600 hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                        slot.startUtc === picked && "border-brand-600 text-brand-700",
                      )}
                    >
                      {timeText(slot.startUtc, clock)}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-body text-muted-foreground">Choose another month.</p>
            )}
          </div>
        </div>
      )}
      <div className="mt-6 flex items-center gap-2 border-t pt-4">
        <Globe2 className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
        <Combobox
          aria-label="Time zone"
          value={clock.zone}
          options={zones}
          onValueChange={onZone}
          searchPlaceholder="Search time zones"
          className="h-8 w-auto max-w-full border-transparent bg-transparent px-1.5 shadow-none"
        />
      </div>
    </div>
  );
}
