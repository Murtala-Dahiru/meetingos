"use client";

import * as React from "react";
import { Repeat, Users, Video } from "lucide-react";
import { hoursOnDay, isBar, layoutBars, layoutDay, eventKey, DAY_MINUTES } from "@/lib/calendar/layout";
import type { CalendarEventView } from "@/lib/calendar/model";
import { dayKeyInZone, dayKeyMinuteToUtc, daysBetween, minutesOfDayInZone, offsetLabel, shiftDayKey } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";
import { colorStyle, dayText, describeEvent, durationText, eventLook, timeRange, timeText, type Clock } from "./format";

/**
 * Day and week grid. A mouse can draw a new event, move one (also to another
 * day) and drag its lower edge. The keyboard does the same on a focused
 * event: Alt+arrows move it, Alt+Shift+up/down change its length, Enter
 * applies, Escape puts it back. On touch, a tap creates or opens, so
 * scrolling never moves anything.
 */

export const HOUR_PX = 52;
const SNAP = 15;
const y = (minute: number) => (minute / 60) * HOUR_PX;
const snap = (minute: number) => Math.round(minute / SNAP) * SNAP;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

export interface TimeChange {
  event: CalendarEventView;
  startUtc: string;
  endUtc: string;
}

type Gesture =
  | { kind: "create"; day: number; anchor: number; start: number; end: number }
  | { kind: "move" | "resize"; event: CalendarEventView; grab: number; startUtc: Date; endUtc: Date; keyboard: boolean };

export function TimeGrid({
  days,
  events,
  clock,
  now,
  hours,
  hoursTimeZone,
  timeOff,
  busyKeys,
  selectedKey,
  onOpen,
  onCreate,
  onChange,
  onOpenDay,
  showDates = true,
}: {
  days: string[];
  events: CalendarEventView[];
  clock: Clock;
  now: Date;
  hours: { weekday: number; startMinute: number; endMinute: number }[];
  hoursTimeZone: string;
  /** Blocked in settings; drawn on the paper behind the events. */
  timeOff: { id: string; name: string; startUtc: string; endUtc: string }[];
  /** Events with a change on its way to the server. */
  busyKeys: Set<string>;
  selectedKey: string | null;
  onOpen: (event: CalendarEventView) => void;
  onCreate: (slot: { startUtc: Date; endUtc: Date; isAllDay: boolean }) => void;
  onChange: (change: TimeChange) => void;
  onOpenDay: (dayKey: string) => void;
  /** Off when the page already shows the day, as the strip on phones does. */
  showDates?: boolean;
}) {
  const { zone } = clock;
  const scroller = React.useRef<HTMLDivElement>(null);
  const columns = React.useRef<HTMLDivElement>(null);
  const [gesture, setGesture] = React.useState<Gesture | null>(null);
  const [message, setMessage] = React.useState("");
  const pointer = React.useRef<{ x: number; y: number; id: number; armed: Gesture; started: boolean } | null>(null);
  const suppressClick = React.useRef(false);
  const today = dayKeyInZone(now, zone);

  const { bars, timed } = React.useMemo(() => {
    const all = { bars: [] as CalendarEventView[], timed: [] as CalendarEventView[] };
    for (const event of events) (isBar(event) ? all.bars : all.timed).push(event);
    return { bars: layoutBars(all.bars, days, zone), timed: all.timed };
  }, [events, days, zone]);
  const moving = gesture && gesture.kind !== "create" ? gesture : null;
  const movingKey = moving ? eventKey(moving.event) : null;
  const layouts = React.useMemo(() => days.map((day) => layoutDay(timed, day, zone)), [days, timed, zone]);
  const open = React.useMemo(() => days.map((day) => hoursOnDay(hours, hoursTimeZone, day, zone)), [days, hours, hoursTimeZone, zone]);
  const away = React.useMemo(() => days.map((day) => layoutDay(timeOff, day, zone)), [days, timeOff, zone]);
  const lanes = Math.max(0, ...bars.map((bar) => bar.lane + 1));

  // Open at the start of the working day, or a little before now.
  const firstHour = Math.min(...open.flat().map((block) => block.start), 9 * 60);
  const showsToday = days.includes(today);
  React.useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const minute = showsToday ? minutesOfDayInZone(new Date(), zone) - 90 : firstHour - 30;
    element.scrollTop = Math.max(0, y(clamp(minute, firstHour - 60, 17 * 60)));
    // Only when the grid appears: later moves keep the position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function locate(clientX: number, clientY: number) {
    const box = columns.current!.getBoundingClientRect();
    const day = clamp(Math.floor(((clientX - box.left) / box.width) * days.length), 0, days.length - 1);
    return { day, minute: clamp(((clientY - box.top) / HOUR_PX) * 60, 0, DAY_MINUTES) };
  }

  function follow(armed: Gesture, clientX: number, clientY: number): Gesture {
    const { day, minute } = locate(clientX, clientY);
    if (armed.kind === "create") {
      const at = snap(minute);
      return { ...armed, start: Math.min(armed.anchor, at), end: Math.max(armed.anchor + SNAP, at) };
    }
    const { event } = armed;
    if (armed.kind === "resize") {
      const startUtc = new Date(event.startUtc);
      const endUtc = dayKeyMinuteToUtc(days[day]!, snap(minute), zone);
      const least = startUtc.getTime() + SNAP * 60_000;
      return { ...armed, startUtc, endUtc: new Date(Math.max(least, endUtc.getTime())) };
    }
    const startUtc = dayKeyMinuteToUtc(days[day]!, clamp(snap(minute - armed.grab), 0, DAY_MINUTES - SNAP), zone);
    return { ...armed, startUtc, endUtc: new Date(startUtc.getTime() + Date.parse(event.endUtc) - Date.parse(event.startUtc)) };
  }

  function commit(done: Gesture) {
    if (done.kind === "create") {
      const day = days[done.day]!;
      onCreate({ startUtc: dayKeyMinuteToUtc(day, done.start, zone), endUtc: dayKeyMinuteToUtc(day, done.end, zone), isAllDay: false });
      return;
    }
    const [startUtc, endUtc] = [done.startUtc.toISOString(), done.endUtc.toISOString()];
    if (startUtc !== done.event.startUtc || endUtc !== done.event.endUtc) onChange({ event: done.event, startUtc, endUtc });
  }

  function arm(event: React.PointerEvent, next: Gesture) {
    if (event.button !== 0 || event.pointerType === "touch") return;
    pointer.current = { x: event.clientX, y: event.clientY, id: event.pointerId, armed: next, started: false };
    suppressClick.current = false;
  }

  function onPointerMove(event: React.PointerEvent) {
    const held = pointer.current;
    if (!held || held.id !== event.pointerId) return;
    if (!held.started) {
      if (Math.hypot(event.clientX - held.x, event.clientY - held.y) < 4) return;
      held.started = true;
      suppressClick.current = true;
      columns.current?.setPointerCapture(event.pointerId);
    }
    // Keep going at the edges of the visible part.
    const box = scroller.current!.getBoundingClientRect();
    if (event.clientY > box.bottom - 28) scroller.current!.scrollTop += 10;
    else if (event.clientY < box.top + 72) scroller.current!.scrollTop -= 10;
    setGesture(follow(held.armed, event.clientX, event.clientY));
  }

  function onPointerUp(event: React.PointerEvent) {
    const held = pointer.current;
    pointer.current = null;
    if (!held?.started) return;
    commit(follow(held.armed, event.clientX, event.clientY));
    setGesture(null);
  }

  const cancel = React.useCallback(() => {
    pointer.current = null;
    setGesture(null);
  }, []);
  React.useEffect(() => {
    if (!gesture) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      cancel();
      setMessage("Change discarded");
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [gesture, cancel]);

  function onEventKeyDown(key: React.KeyboardEvent, event: CalendarEventView) {
    const current = moving && movingKey === eventKey(event) ? moving : null;
    if (current && key.key === "Enter") {
      key.preventDefault();
      setGesture(null);
      commit(current);
      return;
    }
    const step = { ArrowUp: -SNAP, ArrowDown: SNAP }[key.key];
    const dayStep = { ArrowLeft: -1, ArrowRight: 1 }[key.key];
    if (!key.altKey || !event.canEdit || (step === undefined && dayStep === undefined)) return;
    key.preventDefault();
    key.stopPropagation();
    let startUtc = current?.startUtc ?? new Date(event.startUtc);
    let endUtc = current?.endUtc ?? new Date(event.endUtc);
    if (dayStep !== undefined) {
      const day = shiftDayKey(dayKeyInZone(startUtc, zone), dayStep);
      const moved = dayKeyMinuteToUtc(day, minutesOfDayInZone(startUtc, zone), zone);
      if (daysBetween(days[0]!, day) < 0 || daysBetween(day, days[days.length - 1]!) < 0) return;
      endUtc = new Date(moved.getTime() + endUtc.getTime() - startUtc.getTime());
      startUtc = moved;
    } else if (key.shiftKey) {
      endUtc = new Date(Math.max(startUtc.getTime() + SNAP * 60_000, endUtc.getTime() + step! * 60_000));
    } else {
      startUtc = new Date(startUtc.getTime() + step! * 60_000);
      endUtc = new Date(endUtc.getTime() + step! * 60_000);
    }
    setGesture({ kind: key.shiftKey ? "resize" : "move", event, grab: 0, startUtc, endUtc, keyboard: true });
    setMessage(
      `${dayText(dayKeyInZone(startUtc, zone), { weekday: "long" })}, ${timeRange({ startUtc: startUtc.toISOString(), endUtc: endUtc.toISOString() }, clock)}. Enter to apply, Escape to discard.`,
    );
  }

  const ghost = moving
    ? days.map((day) => layoutDay([{ startUtc: moving.startUtc.toISOString(), endUtc: moving.endUtc.toISOString() }], day, zone)[0] ?? null)
    : null;
  const nowMinute = minutesOfDayInZone(now, zone);
  // Dates and all-day events stay on top while the hours scroll below.
  const headerPx = (showDates ? 44 : 0) + (lanes > 0 ? lanes * 24 + 6 : 10);
  const template = { gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(0, 1fr))` };

  return (
    <div ref={scroller} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain [scrollbar-gutter:stable]">
      <p className="sr-only" role="status">
        {message}
      </p>
      {/* Header: dates and all-day bars stay in view. */}
      <div className="sticky top-0 z-20 border-b border-border-strong bg-background">
        <div className={showDates ? "grid" : "hidden"} style={template}>
          <span className="flex items-end justify-end pb-1.5 pr-2 text-2xs text-subtle-foreground" title={zone.replace(/_/g, " ")}>
            {offsetLabel(zone, now).replace("GMT", "GMT\u200b")}
          </span>
          {days.map((day) => (
            <button
              key={day}
              type="button"
              onClick={() => onOpenDay(day)}
              aria-label={dayText(day, { weekday: "long", month: "long", day: "numeric" })}
              aria-current={day === today ? "date" : undefined}
              className="group flex min-w-0 items-baseline gap-1.5 border-l px-2 pb-1.5 pt-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60 max-sm:flex-col max-sm:items-center max-sm:gap-0.5 max-sm:px-0"
            >
              <span className={cn("text-caption", day === today ? "font-medium text-brand-700" : "text-subtle-foreground")}>
                {dayText(day, { weekday: "short" })}
              </span>
              <span
                className={cn(
                  "text-title-3 font-semibold leading-none tabular-nums",
                  day === today ? "text-brand-700" : day < today ? "text-subtle-foreground" : "text-foreground group-hover:text-brand-700",
                )}
              >
                {Number(day.slice(8))}
              </span>
            </button>
          ))}
        </div>
        <div className="relative grid" style={template}>
          <span className="py-1 pr-2 text-right text-2xs leading-5 text-subtle-foreground">{lanes > 0 ? "All day" : ""}</span>
          {days.map((day) => (
            <button
              key={day}
              type="button"
              tabIndex={-1}
              aria-label={`Create an all-day event on ${dayText(day, { weekday: "long", month: "long", day: "numeric" })}`}
              onClick={() =>
                onCreate({ startUtc: dayKeyMinuteToUtc(day, 0, zone), endUtc: dayKeyMinuteToUtc(shiftDayKey(day, 1), 0, zone), isAllDay: true })
              }
              className="border-l hover:bg-surface"
              style={{ minHeight: lanes > 0 ? lanes * 24 + 6 : 10 }}
            />
          ))}
          <div className="pointer-events-none absolute inset-y-0 left-14 right-0 py-0.5">
            {bars.map(({ item, column, span, lane, continuesBefore, continuesAfter }) => (
              <button
                key={eventKey(item)}
                type="button"
                onClick={() => onOpen(item)}
                aria-label={describeEvent(item, clock)}
                className={cn(
                  "pointer-events-auto absolute flex h-[22px] items-center overflow-hidden rounded-[5px] px-1.5 text-left text-caption font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                  eventLook(item),
                  continuesBefore && "rounded-l-none",
                  continuesAfter && "rounded-r-none",
                )}
                style={{
                  ...colorStyle(item.colorToken),
                  top: lane * 24 + 2,
                  left: `calc(${(column / days.length) * 100}% + 2px)`,
                  width: `calc(${(span / days.length) * 100}% - 4px)`,
                }}
              >
                <span aria-hidden="true" className="mr-1.5 h-3 w-[3px] shrink-0 rounded-full bg-[var(--c)]" />
                <span className="truncate">{item.title}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="relative grid" style={{ ...template, height: y(DAY_MINUTES) }}>
        <div className="relative" aria-hidden="true">
          {Array.from({ length: 23 }, (_, index) => index + 1).map((hour) => (
            <span
              key={hour}
              className={cn(
                "absolute right-2 -translate-y-1/2 text-2xs tabular-nums text-subtle-foreground",
                showsToday && Math.abs(nowMinute - hour * 60) < 14 && "invisible",
              )}
              style={{ top: y(hour * 60) }}
            >
              {clock.hour12 ? `${hour % 12 || 12} ${hour < 12 ? "am" : "pm"}` : `${String(hour).padStart(2, "0")}:00`}
            </span>
          ))}
          {showsToday ? (
            <span className="absolute right-1.5 z-10 -translate-y-1/2 text-2xs font-semibold tabular-nums text-brand-700" style={{ top: y(nowMinute) }}>
              {timeText(now, clock)}
            </span>
          ) : null}
        </div>
        <div
          ref={columns}
          className={cn("relative col-start-2 grid select-none", gesture && !("keyboard" in gesture && gesture.keyboard) && "cursor-grabbing")}
          style={{ gridColumn: `2 / span ${days.length}`, gridTemplateColumns: `repeat(${days.length}, minmax(0, 1fr))` }}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={cancel}
        >
          {days.map((day, index) => (
            <div key={day} className="relative border-l bg-surface" role="group" aria-label={dayText(day, { weekday: "long", month: "long", day: "numeric" })}>
              {/* Working hours are clean paper; the rest of the day is shaded. */}
              {open[index]!.map((block) => (
                <div
                  key={block.start}
                  aria-hidden="true"
                  className="absolute inset-x-0 bg-background"
                  style={{ top: y(block.start), height: y(block.end - block.start) }}
                />
              ))}
              {away[index]!.map(({ item, start, end }) => (
                <div
                  key={item.id}
                  className="absolute inset-x-0 bg-surface bg-[repeating-linear-gradient(135deg,var(--color-border)_0_1px,transparent_1px_7px)]"
                  style={{ top: y(start), height: y(end - start) }}
                >
                  <span style={{ top: headerPx + 4 }} className="sticky mx-1 mt-1 inline-block max-w-[calc(100%-0.5rem)] truncate rounded bg-surface px-1 text-2xs text-muted-foreground">{item.name}</span>
                </div>
              ))}
              <div
                className="absolute inset-0 touch-pan-y bg-[linear-gradient(to_bottom,var(--color-border)_1px,transparent_1px)]"
                style={{ backgroundSize: `100% ${HOUR_PX}px` }}
                onPointerDown={(event) => {
                  const minute = Math.floor(locate(event.clientX, event.clientY).minute / SNAP) * SNAP;
                  arm(event, { kind: "create", day: index, anchor: minute, start: minute, end: minute + SNAP });
                }}
                onClick={(event) => {
                  if (suppressClick.current) return;
                  const minute = Math.min(DAY_MINUTES - 30, Math.floor(locate(event.clientX, event.clientY).minute / 30) * 30);
                  onCreate({ startUtc: dayKeyMinuteToUtc(day, minute, zone), endUtc: dayKeyMinuteToUtc(day, minute + 30, zone), isAllDay: false });
                }}
              />
              {layouts[index]!.map((segment) => (
                <EventBlock
                  key={eventKey(segment.item)}
                  segment={segment}
                  narrow={days.length > 1 && segment.width + segment.bleed < 0.6}
                  clock={clock}
                  past={new Date(segment.item.endUtc) < now}
                  dimmed={movingKey === eventKey(segment.item)}
                  busy={busyKeys.has(eventKey(segment.item))}
                  selected={selectedKey === eventKey(segment.item)}
                  onOpen={() => {
                    if (!suppressClick.current && !moving) onOpen(segment.item);
                  }}
                  onKeyDown={(event) => onEventKeyDown(event, segment.item)}
                  onGrab={(event, kind) => {
                    suppressClick.current = false;
                    if (!segment.item.canEdit || busyKeys.has(eventKey(segment.item))) return;
                    const { minute } = locate(event.clientX, event.clientY);
                    arm(event, {
                      kind,
                      event: segment.item,
                      grab: minute - segment.start + (segment.continuesBefore ? DAY_MINUTES : 0),
                      startUtc: new Date(segment.item.startUtc),
                      endUtc: new Date(segment.item.endUtc),
                      keyboard: false,
                    });
                  }}
                />
              ))}
              {ghost?.[index] && moving ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0.5 z-10 overflow-hidden rounded-md border-2 border-[var(--c)] bg-[color-mix(in_oklab,var(--c)_20%,var(--color-background))] px-1.5 py-0.5 shadow-md"
                  style={{ ...colorStyle(moving.event.colorToken), top: y(ghost[index].start), height: Math.max(18, y(ghost[index].end - ghost[index].start)) }}
                >
                  <p className="truncate text-caption font-semibold">{moving.event.title}</p>
                  <p className="truncate text-2xs tabular-nums">
                    {timeRange({ startUtc: moving.startUtc.toISOString(), endUtc: moving.endUtc.toISOString() }, clock)}
                  </p>
                </div>
              ) : null}
              {gesture?.kind === "create" && gesture.day === index ? (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0.5 z-10 rounded-md border-2 border-brand-600 bg-brand-50/80 px-1.5 py-0.5"
                  style={{ top: y(gesture.start), height: y(gesture.end - gesture.start) }}
                >
                  <p className="truncate text-2xs font-semibold tabular-nums text-brand-700">
                    {timeText(dayKeyMinuteToUtc(day, gesture.start, zone), clock)}, {durationText(gesture.end - gesture.start)}
                  </p>
                </div>
              ) : null}
              {day === today ? (
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-10 h-0.5 -translate-y-1/2 bg-brand-600" style={{ top: y(nowMinute) }}>
                  <span className="absolute -left-1 top-1/2 size-2 -translate-y-1/2 rounded-full bg-brand-600" />
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const EventBlock = React.memo(function EventBlock({
  segment,
  narrow,
  clock,
  past,
  dimmed,
  busy,
  selected,
  onOpen,
  onKeyDown,
  onGrab,
}: {
  segment: ReturnType<typeof layoutDay<CalendarEventView>>[number];
  /** Shares a day column of the week: the title gets the room. */
  narrow: boolean;
  clock: Clock;
  past: boolean;
  dimmed: boolean;
  busy: boolean;
  selected: boolean;
  onOpen: () => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  onGrab: (event: React.PointerEvent, kind: "move" | "resize") => void;
}) {
  const { item, start, end, left, bleed, continuesBefore, continuesAfter } = segment;
  const width = segment.width + bleed;
  const height = Math.max(18, y(end - start) - 2);
  const compact = height < 34;
  const guests = item.participants.length > 1;
  return (
    <div
      className={cn("absolute z-[1] transition-opacity", dimmed && "opacity-35", busy && "animate-pulse", selected && "z-[2]")}
      style={{ ...colorStyle(item.colorToken), top: y(start) + 1, height, left: `calc(${left * 100}% + 2px)`, width: `calc(${width * 100}% - 4px)` }}
    >
      <button
        type="button"
        data-event-key={eventKey(item)}
        onClick={onOpen}
        onKeyDown={onKeyDown}
        onPointerDown={(event) => onGrab(event, "move")}
        aria-label={describeEvent(item, clock)}
        aria-keyshortcuts={item.canEdit ? "Alt+ArrowUp Alt+ArrowDown Alt+ArrowLeft Alt+ArrowRight" : undefined}
        className={cn(
          "relative flex size-full overflow-hidden rounded-md pl-2.5 pr-1 text-left transition-shadow hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1 focus-visible:ring-offset-background",
          compact ? "flex-wrap content-start gap-x-1.5" : "flex-col justify-start py-0.5",
          eventLook(item),
          selected ? "ring-2 ring-[var(--c)]" : segment.left > 0 && "ring-1 ring-background",
          past && "[&>*]:opacity-85",
          continuesBefore && "rounded-t-none",
          continuesAfter && "rounded-b-none",
        )}
      >
        <span aria-hidden="true" className="absolute inset-y-0 left-0 w-[3px] bg-[var(--c)]" />
        {/* On one line the time only shows when it fits: otherwise it wraps out of sight. */}
        <span
          style={compact ? { lineHeight: `${height}px` } : undefined}
          className={cn(
            "max-w-full overflow-hidden font-semibold leading-4",
            narrow ? "text-2xs" : "text-caption",
            compact || (height < 56 && !narrow) ? "truncate" : narrow ? "shrink" : "line-clamp-2 break-words",
          )}
        >
          {item.title}
        </span>
        {narrow && height < 72 ? null : (
          <span
            style={compact ? { lineHeight: `${height}px` } : undefined}
            className="max-w-full shrink-0 truncate text-2xs leading-4 tabular-nums text-muted-foreground"
          >
            {compact || narrow ? timeText(item.startUtc, clock) : timeRange(item, clock)}
          </span>
        )}
        {height >= 72 && !narrow ? (
          <span className="mt-auto flex max-w-full items-center gap-1.5 text-muted-foreground [&_svg]:size-3 [&_svg]:shrink-0">
            {item.videoProvider !== "none" || item.videoUrl ? <Video aria-hidden="true" /> : null}
            {guests ? <Users aria-hidden="true" /> : null}
            {item.isRecurring ? <Repeat aria-hidden="true" /> : null}
            {item.location ? <span className="truncate text-2xs">{item.location}</span> : null}
          </span>
        ) : null}
      </button>
      {item.canEdit && !continuesAfter ? (
        <span
          aria-hidden="true"
          onPointerDown={(event) => {
            event.stopPropagation();
            onGrab(event, "resize");
          }}
          className="absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize max-sm:hidden"
        />
      ) : null}
    </div>
  );
});
