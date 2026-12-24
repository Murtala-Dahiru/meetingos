"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { eventDays, eventKey, isBar, layoutBars, monthDays } from "@/lib/calendar/layout";
import type { CalendarEventView } from "@/lib/calendar/model";
import { dayKeyInZone } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";
import { colorStyle, dayText, describeEvent, eventLook, timeText, type Clock } from "./format";

const ROW = 22;

/** Month grid. Rows share the height; each shows as many events as fit. */
export function MonthView({
  anchor,
  weekStartsOn,
  events,
  clock,
  now,
  compact,
  onOpen,
  onCreateOn,
  onOpenDay,
}: {
  anchor: string;
  weekStartsOn: 0 | 1;
  events: CalendarEventView[];
  clock: Clock;
  now: Date;
  /** Phones: marks instead of titles, the chosen day's list is below. */
  compact: boolean;
  onOpen: (event: CalendarEventView) => void;
  onCreateOn: (dayKey: string) => void;
  onOpenDay: (dayKey: string) => void;
}) {
  const days = React.useMemo(() => monthDays(anchor, weekStartsOn), [anchor, weekStartsOn]);
  const weeks = React.useMemo(() => Array.from({ length: days.length / 7 }, (_, index) => days.slice(index * 7, index * 7 + 7)), [days]);
  const today = dayKeyInZone(now, clock.zone);
  const month = anchor.slice(0, 7);
  const grid = React.useRef<HTMLDivElement>(null);
  const [capacity, setCapacity] = React.useState(3);

  React.useEffect(() => {
    const element = grid.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setCapacity(Math.max(1, Math.floor((entry!.contentRect.height / weeks.length - 32) / ROW)));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [weeks.length]);

  const byDay = React.useMemo(() => {
    const map = new Map<string, CalendarEventView[]>(days.map((day) => [day, []]));
    for (const event of events) {
      const { startKey, endKey } = eventDays(event, clock.zone);
      for (const day of days) {
        // A short event past midnight belongs to the evening it started.
        if (isBar(event) ? day >= startKey && day < endKey : day === startKey) map.get(day)!.push(event);
      }
    }
    return map;
  }, [events, days, clock.zone]);

  return (
    <div className={cn("flex min-h-0 flex-col", compact ? "flex-none" : "flex-1")} role="grid" aria-label={dayText(`${month}-01`, { month: "long", year: "numeric" })}>
      <div role="row" className="grid grid-cols-7 border-b border-border-strong">
        {weeks[0]!.map((day) => (
          <span key={day} role="columnheader" className="px-2 py-1.5 text-caption text-subtle-foreground max-sm:text-center">
            {dayText(day, { weekday: compact ? "narrow" : "short" })}
          </span>
        ))}
      </div>
      <div ref={grid} className={cn("grid min-h-0 flex-1", compact ? "auto-rows-[3.25rem] flex-none" : "overflow-y-auto")} style={compact ? undefined : { gridTemplateRows: `repeat(${weeks.length}, minmax(6rem, 1fr))` }}>
        {weeks.map((week) => {
          const bars = compact ? [] : layoutBars([...new Set(week.flatMap((day) => byDay.get(day)!.filter(isBar)))], week, clock.zone);
          const cells = week.map((day, column) => {
            const all = byDay.get(day)!;
            const covering = bars.filter((bar) => bar.column <= column && bar.column + bar.span > column);
            const timed = all.filter((event) => !isBar(event)).sort((a, b) => a.startUtc.localeCompare(b.startUtc));
            const lanes = Math.max(0, ...covering.map((bar) => bar.lane + 1));
            // One line is kept for "n more" when not everything fits.
            return { day, all, covering, timed, room: lanes + timed.length > capacity ? Math.max(0, capacity - 1) : capacity };
          });
          const visibleBars = bars.filter((bar) => cells.slice(bar.column, bar.column + bar.span).every((cell) => bar.lane < cell.room));
          return (
            <div key={week[0]} role="row" className="relative grid grid-cols-7 border-b last:border-b-0">
              {cells.map(({ day, all, covering, timed, room }) => {
                const lanes = Math.max(0, ...covering.filter((bar) => visibleBars.includes(bar)).map((bar) => bar.lane + 1));
                const shown = timed.slice(0, Math.max(0, room - lanes));
                const hidden = covering.filter((bar) => !visibleBars.includes(bar)).length + timed.length - shown.length;
                const selected = compact && day === anchor;
                return (
                  <div
                    key={day}
                    role="gridcell"
                    aria-selected={compact ? selected : undefined}
                    className={cn("group relative min-w-0 border-l first:border-l-0", day.slice(0, 7) !== month && "bg-surface")}
                  >
                    <button
                      type="button"
                      onClick={() => onOpenDay(day)}
                      aria-current={day === today ? "date" : undefined}
                      aria-label={`${dayText(day, { weekday: "long", month: "long", day: "numeric" })}, ${all.length} event${all.length === 1 ? "" : "s"}`}
                      className={cn(
                        "z-[2] flex items-center justify-center text-caption tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                        compact ? "size-full flex-col gap-1 focus-visible:ring-inset" : "relative m-1 h-6 min-w-6 rounded-full px-1 hover:bg-surface-strong",
                      )}
                    >
                      <span
                        className={cn(
                          compact && "flex size-7 items-center justify-center rounded-full",
                          day === today ? "font-semibold text-brand-700" : day.slice(0, 7) !== month ? "text-subtle-foreground" : "font-medium text-foreground",
                          selected && "bg-ink text-ink-foreground",
                        )}
                      >
                        {day.endsWith("-01") && !compact ? dayText(day, { month: "short", day: "numeric" }) : Number(day.slice(8))}
                      </span>
                      {compact ? (
                        <span className="flex h-1 gap-0.5" aria-hidden="true">
                          {all.slice(0, 4).map((event) => (
                            <span key={eventKey(event)} className="size-1 rounded-full bg-[var(--c)]" style={colorStyle(event.colorToken)} />
                          ))}
                        </span>
                      ) : null}
                      {!compact && day === today ? <span aria-hidden="true" className="absolute inset-x-1.5 -bottom-0.5 h-0.5 rounded-full bg-brand-600" /> : null}
                    </button>
                    {compact ? null : (
                      <>
                        <button
                          type="button"
                          tabIndex={-1}
                          onClick={() => onCreateOn(day)}
                          aria-label={`Create an event on ${dayText(day, { month: "long", day: "numeric" })}`}
                          className="absolute inset-0"
                        >
                          <Plus aria-hidden="true" className="absolute right-1.5 top-2 size-3.5 text-subtle-foreground opacity-0 transition-opacity group-hover:opacity-100" />
                        </button>
                        <div className="pointer-events-none absolute inset-x-1 top-8 z-[1]" style={{ paddingTop: lanes * ROW }}>
                          {shown.map((event) => (
                            <button
                              key={eventKey(event)}
                              type="button"
                              onClick={() => onOpen(event)}
                              aria-label={describeEvent(event, clock)}
                              className={cn(
                                "pointer-events-auto flex h-[20px] w-full items-center gap-1.5 rounded px-1 text-left text-caption hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                                event.myRsvp === "declined" && "text-subtle-foreground line-through",
                              )}
                              style={{ ...colorStyle(event.colorToken), marginBottom: ROW - 20 }}
                            >
                              <span
                                aria-hidden="true"
                                className={cn("h-3 w-[3px] shrink-0 rounded-full", event.status === "tentative" ? "border border-[var(--c)]" : "bg-[var(--c)]")}
                              />
                              <span className="shrink-0 tabular-nums text-subtle-foreground max-lg:hidden">{timeText(event.startUtc, clock)}</span>
                              <span className="truncate font-medium text-foreground">{event.title}</span>
                            </button>
                          ))}
                          {hidden > 0 ? (
                            <Popover>
                              <PopoverTrigger className="pointer-events-auto flex h-[20px] items-center rounded px-1 text-caption font-medium text-muted-foreground hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                                {hidden} more
                              </PopoverTrigger>
                              <PopoverContent align="start" className="w-72 p-2">
                                <p className="px-2 pb-1.5 pt-1 text-body font-semibold">{dayText(day, { weekday: "long", month: "long", day: "numeric" })}</p>
                                <ul className="max-h-72 overflow-y-auto">
                                  {all.map((event) => (
                                    <li key={eventKey(event)}>
                                      <button
                                        type="button"
                                        onClick={() => onOpen(event)}
                                        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                                        style={colorStyle(event.colorToken)}
                                      >
                                        <span aria-hidden="true" className="h-4 w-[3px] shrink-0 rounded-full bg-[var(--c)]" />
                                        <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{event.title}</span>
                                        <span className="shrink-0 text-caption tabular-nums text-subtle-foreground">
                                          {event.isAllDay ? "All day" : timeText(event.startUtc, clock)}
                                        </span>
                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              </PopoverContent>
                            </Popover>
                          ) : null}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
              {visibleBars.map(({ item, column, span, lane, continuesBefore, continuesAfter }) => (
                  <button
                    key={eventKey(item)}
                    type="button"
                    onClick={() => onOpen(item)}
                    aria-label={describeEvent(item, clock)}
                    className={cn(
                      "absolute z-[2] flex h-[20px] items-center overflow-hidden rounded-[5px] px-1.5 text-left text-caption font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                      eventLook(item),
                      continuesBefore && "rounded-l-none",
                      continuesAfter && "rounded-r-none",
                    )}
                    style={{
                      ...colorStyle(item.colorToken),
                      top: 32 + lane * ROW,
                      left: `calc(${(column / 7) * 100}% + 4px)`,
                      width: `calc(${(span / 7) * 100}% - 8px)`,
                    }}
                  >
                    <span aria-hidden="true" className="mr-1.5 h-3 w-[3px] shrink-0 rounded-full bg-[var(--c)]" />
                    <span className="truncate">{item.title}</span>
                  </button>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
