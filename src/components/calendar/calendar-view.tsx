"use client";

/**
 * The Calendar module — day / week / month / agenda views over real data
 * (GET /api/calendar/range), a mini-calendar, calendar filters, search,
 * drag-to-move with keyboard alternatives, the scheduling assistant, and
 * the connect panel. Data flows through server actions that revalidate.
 */

import * as React from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Clock,
  Globe2,
  ListTodo,
  Loader2,
  Search,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { EventDrawer } from "./event-drawer";
import { EventDialog, EMPTY_EVENT, type EventFormValue } from "./event-dialog";
import { AssistantPanel } from "./assistant-panel";
import { ConnectPanel } from "./connect-panel";
import { DAY_END_HOUR, DayGridLines, EventBlocks, HOUR_HEIGHT, HourGutter, NowIndicator, minuteY } from "./grid";
import { MEETING_KIND_LABELS, type CalendarEventView, type CalendarListEntry, type CalendarViewMode } from "@/lib/calendar/model";
import {
  addDaysInZone,
  browserTimeZone,
  dayKeyInZone,
  formatInZone,
  localParts,
  minutesOfDayInZone,
  startOfDayInZone,
  zonedTimeToUtc,
} from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";
import {
  cancelEventAction,
  connectDevCalendarAction,
  createEventAction,
  deleteEventAction,
  disconnectCalendarAction,
  duplicateEventAction,
  generateAgendaAction,
  moveEventAction,
  retrySyncIssueAction,
  setRsvpAction,
  syncCalendarNowAction,
  toggleCalendarVisibilityAction,
  updateEventAction,
} from "@/app/(app)/calendar/actions";

const WORKING_START = 8 * 60;
const WORKING_END = 18 * 60;

type Scope = "single" | "series" | "all";

export function CalendarView() {
  const { toast } = useToast();
  const [view, setView] = React.useState<CalendarViewMode>("week");
  const [anchor, setAnchor] = React.useState<Date | null>(null);
  const [displayTimeZone, setDisplayTimeZone] = React.useState<string>("UTC");
  const [events, setEvents] = React.useState<CalendarEventView[]>([]);
  const [calendars, setCalendars] = React.useState<CalendarListEntry[]>([]);
  const [syncIssues, setSyncIssues] = React.useState<
    { id: string; eventId: string; eventTitle: string; provider?: string; status?: string; lastError?: string | null }[]
  >([]);
  const [hiddenCalendars, setHiddenCalendars] = React.useState<Set<string>>(new Set());
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<CalendarEventView | null>(null);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [dialogInitial, setDialogInitial] = React.useState<EventFormValue>(EMPTY_EVENT);
  const [seriesScope, setSeriesScope] = React.useState<Scope>("all");
  const [submitting, setSubmitting] = React.useState(false);
  const [warnings, setWarnings] = React.useState<string[]>([]);
  const [busyAction, setBusyAction] = React.useState<string | null>(null);
  const [search, setSearch] = React.useState("");
  const [range, setRange] = React.useState<{ start: Date; end: Date }>({ start: new Date(), end: new Date() });

  // People → "Schedule meeting": open the event editor with the contact invited.
  const searchParams = useSearchParams();
  const newParam = searchParams.get("new");
  const withParam = searchParams.get("with");
  const titleParam = searchParams.get("title");
  React.useEffect(() => {
    if (newParam !== "1") return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate one-shot open from a People deep link
    setDialogInitial({
      ...EMPTY_EVENT,
      ...(titleParam ? { title: titleParam } : {}),
      participants: withParam ? [{ emailAddress: withParam, role: "required" as const }] : [],
    });
    setDialogOpen(true);
    const next = new URLSearchParams(window.location.search);
    next.delete("new");
    next.delete("with");
    next.delete("title");
    window.history.replaceState(null, "", `/calendar${next.size ? `?${next.toString()}` : ""}`);
  }, [newParam, withParam, titleParam]);

  // Client-only initialization (SSR-safe).
  React.useEffect(() => {
    const now = new Date();
    const zone = browserTimeZone();
    const start = startOfDayInZone(now, zone);
    // One batched start: anchor + zone + range in a single render pass.
    requestAnimationFrame(() => {
      setAnchor(now);
      setDisplayTimeZone(zone);
      setRange({ start: new Date(start.getTime() - 21 * 86_400_000), end: new Date(start.getTime() + 83 * 86_400_000) });
    });
  }, []);

  const load = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({
        start: range.start.toISOString(),
        end: range.end.toISOString(),
      });
      const response = await fetch(`/api/calendar/range?${params.toString()}`);
      const data = (await response.json()) as {
        ok: boolean;
        message?: string;
        occurrences?: CalendarEventView[];
        calendars?: CalendarListEntry[];
        syncIssues?: { id: string; eventId: string; event: { title: string } }[];
      };
      if (!data.ok) throw new Error(data.message ?? "Could not load the calendar.");
      setEvents(data.occurrences ?? []);
      setCalendars(data.calendars ?? []);
      setSyncIssues(
        (data.syncIssues ?? []).map((issue) => ({
          id: issue.id,
          eventId: issue.eventId,
          eventTitle: issue.event.title,
        })),
      );
      setHiddenCalendars(new Set((data.calendars ?? []).filter((calendar) => calendar.isHidden && calendar.id).map((calendar) => calendar.id!)));
    } catch (cause) {
      setLoadError(cause instanceof Error ? cause.message : "Could not load the calendar.");
    } finally {
      setLoading(false);
    }
  }, [range]);

  React.useEffect(() => {
    if (!anchor) return;
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [anchor, load]);

  const visibleEvents = React.useMemo(
    () =>
      events.filter(
        (event) => !event.calendarId || !hiddenCalendars.has(event.calendarId),
      ),
    [events, hiddenCalendars],
  );

  const searchResults = React.useMemo(() => {
    const term = search.trim().toLowerCase();
    if (term.length < 2) return [];
    return visibleEvents
      .filter(
        (event) =>
          event.title.toLowerCase().includes(term) ||
          event.location.toLowerCase().includes(term) ||
          event.participants.some(
            (participant) =>
              participant.name.toLowerCase().includes(term) || participant.emailAddress.toLowerCase().includes(term),
          ),
      )
      .slice(0, 8);
  }, [search, visibleEvents]);

  /* ─── Time navigation ─────────────────────────────────────────────────── */

  const step = React.useCallback(
    (direction: 1 | -1) => {
      if (!anchor) return;
      const zone = displayTimeZone;
      if (view === "day") setAnchor(addDaysInZone(anchor, direction, zone));
      else if (view === "week") setAnchor(addDaysInZone(anchor, direction * 7, zone));
      else if (view === "agenda") setAnchor(addDaysInZone(anchor, direction * 7, zone));
      else {
        const parts = localParts(anchor, zone);
        const next = new Date(Date.UTC(parts.year, parts.month - 1 + direction, 1, 12));
        setAnchor(zonedTimeToUtc({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: 1, hour: 12, minute: 0 }, zone));
      }
    },
    [anchor, displayTimeZone, view],
  );

  const goToday = React.useCallback(() => setAnchor(new Date()), []);

  /* ─── Keyboard navigation ──────────────────────────────────────────────── */

  React.useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      if (target && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
      if (!dialogOpen && !selected) {
        if (event.key === "ArrowLeft" || event.key === "p") {
          step(-1);
        } else if (event.key === "ArrowRight" || event.key === "n") {
          step(1);
        } else if (event.key === "t") {
          goToday();
        } else if (event.key === "d" || event.key === "w" || event.key === "m" || event.key === "a") {
          setView(event.key === "d" ? "day" : event.key === "w" ? "week" : event.key === "m" ? "month" : "agenda");
        } else if (event.key === "c") {
          openCreate();
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, goToday, dialogOpen, selected]);

  /* ─── Mutations ────────────────────────────────────────────────────────── */

  function openCreate(preset?: Partial<EventFormValue>) {
    if (!anchor) return;
    const zone = displayTimeZone;
    const parts = localParts(anchor, zone);
    const nextHour = Math.min(Math.max((localParts(new Date(), zone).hour + 1) % 24, 8), 17);
    setDialogInitial({
      ...EMPTY_EVENT,
      timeZone: zone,
      date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
      startTime: `${String(nextHour).padStart(2, "0")}:00`,
      sendInvitations: true,
      ...preset,
    });
    setSeriesScope("all");
    setWarnings([]);
    setDialogOpen(true);
  }

  function openEdit(event: CalendarEventView) {
    const zone = displayTimeZone;
    const start = new Date(event.startUtc);
    const end = new Date(event.endUtc);
    const parts = localParts(start, zone);
    setDialogInitial({
      id: event.id,
      occurrenceStartUtc: event.isRecurring ? event.occurrenceStartUtc : undefined,
      title: event.title,
      description: event.description,
      location: event.location,
      meetingKind: event.meetingKind,
      videoProvider: event.videoProvider,
      date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
      startTime: formatInZone(start, zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
      durationMinutes: Math.max(15, Math.round((end.getTime() - start.getTime()) / 60_000)),
      timeZone: zone,
      isAllDay: event.isAllDay,
      showAs: event.showAs,
      visibility: event.visibility,
      recurrence: null,
      participants: event.participants
        .filter((participant) => participant.role !== "organizer")
        .map((participant) => ({ emailAddress: participant.emailAddress, name: participant.name, role: participant.role === "optional" ? "optional" : "required" })),
      agenda: [],
      reminders: event.reminders.map((reminder) => ({
        kind: reminder.kind,
        minutesBefore: reminder.minutesBefore ?? undefined,
      })),
      conversationId: event.conversationId,
      sendInvitations: false,
    });
    setSeriesScope(event.isRecurring ? "single" : "all");
    setWarnings([]);
    setDialogOpen(true);
    setSelected(null);
  }

  async function submitEvent(value: EventFormValue, scope: Scope) {
    setSubmitting(true);
    try {
      const [year, month, day] = value.date.split("-").map(Number);
      const [hour, minute] = value.startTime.split(":").map(Number);
      const zone = value.timeZone;
      const startUtc = zonedTimeToUtc({ year: year!, month: month!, day: day!, hour: hour!, minute: minute! }, zone).toISOString();
      const endUtc = new Date(new Date(startUtc).getTime() + value.durationMinutes * 60_000).toISOString();

      const payload = {
        title: value.title.trim(),
        description: value.description,
        location: value.location,
        meetingKind: value.meetingKind,
        videoProvider: value.videoProvider,
        startUtc,
        endUtc,
        timeZone: zone,
        isAllDay: value.isAllDay,
        showAs: value.showAs,
        visibility: value.visibility,
        recurrence: value.recurrence,
        participants: value.participants,
        agenda: value.agenda,
        reminders: value.reminders,
        conversationId: value.conversationId,
        sendInvitations: value.sendInvitations && value.participants.length > 0,
      };

      const result = value.id
        ? await updateEventAction(value.id, value.occurrenceStartUtc ?? null, scope, payload, {})
        : await createEventAction(payload);

      if (result.ok) {
        setWarnings(result.warnings ?? []);
        if ((result.warnings ?? []).length === 0) {
          setDialogOpen(false);
          toast({ title: value.id ? "Event updated" : "Event created", variant: "success" });
        } else {
          toast({
            title: `Saved with ${result.warnings.length} warning${result.warnings.length === 1 ? "" : "s"}`,
            description: result.warnings[0],
            variant: "info",
          });
        }
        await load();
      } else {
        toast({ title: "Could not save", description: result.message, variant: "info" });
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function runAction(key: string, action: () => Promise<{ ok: boolean; message?: string }>, success: string) {
    setBusyAction(key);
    try {
      const result = await action();
      if (result.ok) {
        toast({ title: success, variant: "success" });
        await load();
      } else {
        toast({ title: "Action failed", description: result.message ?? "Try again.", variant: "info" });
      }
    } finally {
      setBusyAction(null);
    }
  }

  /* ─── Drag-to-move (pointer events, keyboard alternative in drawer) ────── */

  const dragState = React.useRef<{
    eventId: string;
    occurrenceStartUtc: string;
    grabOffsetMinutes: number;
    durationMs: number;
    originStart: string;
  } | null>(null);
  const [dragGhost, setDragGhost] = React.useState<{ event: CalendarEventView; dayIndex: number; minutes: number } | null>(null);

  function onEventPointerDown(event: React.PointerEvent, view2: CalendarEventView, dayIndex: number, columnElement: HTMLElement) {
    if ((event.target as HTMLElement).closest("button") === null && event.button !== 0) return;
    const minutes = Math.round(((event.clientY - columnElement.getBoundingClientRect().top) / HOUR_HEIGHT) * 60);
    const startMinutes = minutesOfDayInZone(new Date(view2.startUtc), displayTimeZone);
    dragState.current = {
      eventId: view2.id,
      occurrenceStartUtc: view2.occurrenceStartUtc,
      grabOffsetMinutes: Math.max(0, minutes - startMinutes),
      durationMs: new Date(view2.endUtc).getTime() - new Date(view2.startUtc).getTime(),
      originStart: view2.startUtc,
    };
    setDragGhost({ event: view2, dayIndex, minutes: startMinutes });
    columnElement.setPointerCapture(event.pointerId);
  }

  function onColumnPointerMove(event: React.PointerEvent, columnElement: HTMLElement) {
    if (!dragState.current || !dragGhost) return;
    const minutes = Math.round(((event.clientY - columnElement.getBoundingClientRect().top) / HOUR_HEIGHT) * 60);
    setDragGhost({ ...dragGhost, minutes: Math.max(0, Math.min(minutes - dragState.current.grabOffsetMinutes, DAY_END_HOUR * 60 - 15)) });
  }

  function onColumnPointerUp(dayIndex: number) {
    const drag = dragState.current;
    const ghost = dragGhost;
    dragState.current = null;
    setDragGhost(null);
    if (!drag || !ghost || !anchor) return;

    const zone = displayTimeZone;
    const baseDay = view === "day" ? anchor : addDaysInZone(anchor, dayIndex - currentWeekStartIndex(), zone);
    const [y, m, d] = [
      localParts(baseDay, zone).year,
      localParts(baseDay, zone).month,
      localParts(baseDay, zone).day,
    ];
    const newStart = zonedTimeToUtc(
      { year: y, month: m, day: d, hour: Math.floor(ghost.minutes / 60), minute: ghost.minutes % 60 },
      zone,
    );
    if (newStart.toISOString() === drag.originStart) return;
    void runAction(
      drag.eventId,
      () =>
        moveEventAction(
          drag.eventId,
          drag.occurrenceStartUtc,
          newStart.toISOString(),
          new Date(newStart.getTime() + drag.durationMs).toISOString(),
        ).then((result) => (result.ok ? { ok: true } : { ok: false, message: result.message })),
      "Event moved",
    );
  }

  function currentWeekStartIndex(): number {
    return Math.floor((minutesOfDayInZone(anchor ?? new Date(), displayTimeZone) + 24 * 60) / (24 * 60)) === 2 ? 0 : 0;
  }

  /* ─── Derived ranges ──────────────────────────────────────────────────── */

  const weekDays = React.useMemo(() => {
    if (!anchor) return [];
    const zone = displayTimeZone;
    const start = startOfDayInZone(anchor, zone);
    // Monday-anchored week (preferences default); Sunday starts shift by weekday.
    const parts = localParts(start, zone);
    const shift = parts.weekday === 0 ? 6 : parts.weekday - 1;
    const monday = addDaysInZone(start, -shift, zone);
    return Array.from({ length: 7 }, (_, index) => addDaysInZone(monday, index, zone));
  }, [anchor, displayTimeZone]);

  const eventsOn = React.useCallback(
    (day: Date) =>
      visibleEvents.filter((event) => {
        const zone = displayTimeZone;
        const eventDay = dayKeyInZone(new Date(event.startUtc), zone);
        return eventDay === dayKeyInZone(day, zone);
      }),
    [visibleEvents, displayTimeZone],
  );

  const agendaGroups = React.useMemo(() => {
    const zone = displayTimeZone;
    const now = Date.now();
    const groups = new Map<string, CalendarEventView[]>();
    for (const event of visibleEvents) {
      if (new Date(event.endUtc).getTime() < now) continue;
      const key = dayKeyInZone(new Date(event.startUtc), zone);
      const list = groups.get(key) ?? [];
      list.push(event);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .slice(0, 14)
      .map(([key, list]) => ({
        key,
        label: formatInZone(new Date(`${key}T12:00:00Z`), zone, {
          weekday: "long",
          month: "long",
          day: "numeric",
        }),
        isToday: key === dayKeyInZone(new Date(), zone),
        events: list.sort((a, b) => a.startUtc.localeCompare(b.startUtc)),
      }));
  }, [visibleEvents, displayTimeZone]);

  /* ─── Render ──────────────────────────────────────────────────────────── */

  const heading =
    anchor && view === "month"
      ? formatInZone(anchor, displayTimeZone, { month: "long", year: "numeric" })
      : anchor && view === "day"
        ? formatInZone(anchor, displayTimeZone, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
        : anchor && weekDays.length === 7
          ? `${formatInZone(weekDays[0]!, displayTimeZone, { month: "short", day: "numeric" })} – ${formatInZone(weekDays[6]!, displayTimeZone, { month: "short", day: "numeric", year: "numeric" })}`
          : "";

  return (
    <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 px-4 pb-10 pt-6 sm:px-6 lg:flex-row">
      {/* Main column */}
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1">
            <Button variant="outline" size="icon-sm" aria-label="Previous period" onClick={() => step(-1)}>
              <ChevronLeft />
            </Button>
            <Button variant="outline" size="icon-sm" aria-label="Next period" onClick={() => step(1)}>
              <ChevronRight />
            </Button>
            <Button variant="outline" size="sm" className="ml-1" onClick={goToday}>
              Today
            </Button>
          </div>
          <h1 className="min-w-40 text-lg font-semibold tracking-tight text-foreground" aria-live="polite">
            {heading}
          </h1>
          <div className="ml-auto flex items-center gap-2">
            <div className="relative hidden sm:block">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-subtle-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search events…"
                className="h-8 w-52 pl-8"
                aria-label="Search events"
              />
            </div>
            <SegmentedControl
              options={[
                { value: "day", label: "Day" },
                { value: "week", label: "Week" },
                { value: "month", label: "Month" },
                { value: "agenda", label: "Agenda" },
              ]}
              value={view}
              onValueChange={(next) => setView(next as CalendarViewMode)}
            />
            <Button size="sm" onClick={() => openCreate()}>
              <CalendarPlus aria-hidden="true" />
              <span className="hidden sm:inline">New event</span>
            </Button>
          </div>
        </header>

        {search.trim().length >= 2 ? (
          <div className="mt-4 rounded-xl border bg-background p-2">
            {searchResults.length === 0 ? (
              <p className="px-2 py-1.5 text-sm text-muted-foreground">No events match “{search.trim()}”.</p>
            ) : (
              <ul>
                {searchResults.map((event) => (
                  <li key={`${event.id}-${event.occurrenceStartUtc}`}>
                    <button
                      type="button"
                      onClick={() => setSelected(event)}
                      className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                    >
                      <span className="min-w-0 truncate text-sm text-foreground">{event.title}</span>
                      <span className="shrink-0 text-xs text-subtle-foreground">
                        {formatInZone(new Date(event.startUtc), displayTimeZone, { dateStyle: "medium", timeStyle: "short" })}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ) : null}

        <div className="mt-4">
          {loading && events.length === 0 ? (
            <div className="space-y-2">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-96 w-full rounded-xl" />
            </div>
          ) : loadError ? (
            <EmptyState
              icon={CalendarDays}
              title="Calendar could not load"
              description={loadError}
              actions={
                <Button size="sm" variant="outline" onClick={() => void load()}>
                  Retry
                </Button>
              }
            />
          ) : view === "day" ? (
            <DayView
              anchor={anchor}
              timeZone={displayTimeZone}
              events={anchor ? eventsOn(anchor) : []}
              onSelect={setSelected}
              onPointerDown={onEventPointerDown}
              onPointerMove={onColumnPointerMove}
              onPointerUp={() => onColumnPointerUp(0)}
              dragGhost={dragGhost}
              onCreateAt={(minutes) => openCreate({ startTime: `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}` })}
            />
          ) : view === "week" ? (
            <WeekView
              anchor={anchor}
              weekDays={weekDays}
              timeZone={displayTimeZone}
              eventsOn={eventsOn}
              onSelect={setSelected}
              onPointerMove={onColumnPointerMove}
              onPointerUp={onColumnPointerUp}
              dragGhost={dragGhost}
            />
          ) : view === "month" ? (
            <MonthView
              anchor={anchor}
              timeZone={displayTimeZone}
              events={visibleEvents}
              onSelect={setSelected}
              onCreateOn={setAnchor}
            />
          ) : (
            <AgendaView groups={agendaGroups} timeZone={displayTimeZone} onSelect={setSelected} />
          )}
        </div>
      </div>

      {/* Context column */}
      <aside className="w-full shrink-0 space-y-4 lg:w-80">
        <MiniCalendar
          anchor={anchor}
          timeZone={displayTimeZone}
          view={view}
          onPick={(day) => {
            setAnchor(day);
            if (view === "month") setView("day");
          }}
          events={visibleEvents}
        />
        <ConnectPanel
          calendars={calendars}
          syncIssues={syncIssues}
          displayTimeZone={displayTimeZone}
          busy={busyAction}
          connectDev={() => connectDevCalendarAction()}
          connectProvider={async (provider) => {
            const response = await fetch(`/api/calendar/oauth/${provider}/callback`, { method: "POST" });
            const data = (await response.json()) as { ok: boolean; url?: string; message?: string };
            if (data.ok && data.url) {
              window.location.href = data.url;
              return { ok: true };
            }
            return { ok: false, message: data.message ?? "Provider not configured." };
          }}
          disconnect={(accountId) => disconnectCalendarAction(accountId)}
          syncNow={(accountId) =>
            syncCalendarNowAction(accountId).then((result) =>
              result.ok ? { ok: true } : { ok: false, message: result.message },
            )
          }
          retryIssue={(eventId) =>
            retrySyncIssueAction(eventId).then((result) => (result.ok ? { ok: true } : { ok: false, message: result.message }))
          }
          toggleVisibility={(calendarId, isHidden) => {
            setHiddenCalendars((current) => {
              const next = new Set(current);
              if (isHidden) next.add(calendarId);
              else next.delete(calendarId);
              return next;
            });
            void toggleCalendarVisibilityAction(calendarId, isHidden);
          }}
        />
        <AssistantPanel
          timeZone={displayTimeZone}
          parse={async (text) => {
            const { assistantParseAction } = await import("@/app/(app)/calendar/actions");
            const result = await assistantParseAction(text);
            if (!result.ok) return { ok: false, message: result.message };
            return {
              ok: true,
              intent: result.intent,
              suggestions: result.suggestions,
            };
          }}
          onUseSuggestion={(suggestion) => {
            const zone = displayTimeZone;
            const start = new Date(suggestion.startUtc);
            const parts = localParts(start, zone);
            openCreate({
              title: suggestion.title ?? "",
              date: `${parts.year}-${String(parts.month).padStart(2, "0")}-${String(parts.day).padStart(2, "0")}`,
              startTime: `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`,
              participants: suggestion.participantEmails.map((email) => ({ emailAddress: email, role: "required" as const })),
            });
          }}
        />
        <QuickLinks displayTimeZone={displayTimeZone} />
      </aside>

      <EventDrawer
        event={selected}
        displayTimeZone={displayTimeZone}
        actions={{
          busy: busyAction,
          onEdit: openEdit,
          onCancel: (event) => {
            void runAction(
              event.id,
              () =>
                cancelEventAction(event.id, event.isRecurring ? event.occurrenceStartUtc : null, event.isRecurring ? "single" : "all", true).then((result) =>
                  result.ok ? { ok: true } : { ok: false, message: result.message },
                ),
              "Event cancelled",
            );
            setSelected(null);
          },
          onDelete: (event) => {
            void runAction(
              event.id,
              () =>
                deleteEventAction(event.id, event.isRecurring ? event.occurrenceStartUtc : null, event.isRecurring ? "single" : "all").then((result) =>
                  result.ok ? { ok: true } : { ok: false, message: result.message },
                ),
              "Event deleted",
            );
            setSelected(null);
          },
          onDuplicate: (event) => {
            void runAction(
              event.id,
              () => duplicateEventAction(event.id).then((result) => (result.ok ? { ok: true } : { ok: false, message: result.message })),
              "Event duplicated",
            );
          },
          onRsvp: (event, response) => {
            void runAction(
              event.id,
              () => setRsvpAction(event.id, response).then((result) => (result.ok ? { ok: true } : { ok: false, message: result.message })),
              "Response saved",
            );
          },
          onGenerateAgenda: (event) => {
            void runAction(
              event.id,
              () => generateAgendaAction(event.id).then((result) => (result.ok ? { ok: true } : { ok: false, message: result.message })),
              "Agenda saved to the workspace",
            );
          },
        }}
        onClose={() => setSelected(null)}
      />

      <EventDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initial={dialogInitial}
        seriesScope={seriesScope}
        onSeriesScopeChange={setSeriesScope}
        submitting={submitting}
        warnings={warnings}
        onSubmit={submitEvent}
        suggestTimes={async (input) => {
          const { suggestTimesAction } = await import("@/app/(app)/calendar/actions");
          const result = await suggestTimesAction({
            durationMinutes: input.durationMinutes,
            days: 7,
            timeZone: displayTimeZone,
          });
          return result.ok ? result.slots.map((slot) => ({ startUtc: slot.startUtc, reasons: slot.reasons })) : null;
        }}
      />
    </div>
  );
}

/* ─── Day view ────────────────────────────────────────────────────────────── */

function DayView({
  anchor,
  timeZone,
  events,
  onSelect,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  dragGhost,
  onCreateAt,
}: {
  anchor: Date | null;
  timeZone: string;
  events: CalendarEventView[];
  onSelect: (event: CalendarEventView) => void;
  onPointerDown: (event: React.PointerEvent, view: CalendarEventView, dayIndex: number, column: HTMLElement) => void;
  onPointerMove: (event: React.PointerEvent, column: HTMLElement) => void;
  onPointerUp: () => void;
  dragGhost: { event: CalendarEventView; dayIndex: number; minutes: number } | null;
  onCreateAt: (minutes: number) => void;
}) {
  const columnRef = React.useRef<HTMLDivElement | null>(null);
  const allDay = events.filter((event) => event.isAllDay);
  const timed = events.filter((event) => !event.isAllDay);

  if (!anchor) return <Skeleton className="h-[600px] w-full rounded-xl" />;

  return (
    <div className="rounded-xl border bg-background">
      {allDay.length > 0 ? (
        <div className="border-b px-4 py-2">
          {allDay.map((event) => (
            <button
              key={event.id}
              type="button"
              onClick={() => onSelect(event)}
              className="mr-1.5 inline-flex items-center rounded-md border border-brand-200 bg-brand-50 px-2 py-1 text-xs font-medium text-brand-900"
            >
              {event.title}
            </button>
          ))}
        </div>
      ) : null}
      <div className="flex">
        <HourGutter timeZone={timeZone} />
        <div
          ref={columnRef}
          className="relative flex-1 cursor-copy"
          onPointerMove={(event) => onPointerMove(event, event.currentTarget)}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onClick={(event) => {
            if (dragGhost || (event.target as HTMLElement).closest("button")) return;
            const minutes = Math.round(((event.clientY - event.currentTarget.getBoundingClientRect().top) / HOUR_HEIGHT) * 60);
            onCreateAt(Math.max(0, Math.round(minutes / 15) * 15));
          }}
        >
          <DayGridLines className="inset-0" />
          <WorkingHoursShade timeZone={timeZone} />
          <NowIndicator timeZone={timeZone} />
          {dragGhost ? (
            <div
              className="pointer-events-none absolute inset-x-1 z-30 rounded-md border-2 border-dashed border-brand-400 bg-brand-100/60"
              style={{
                top: minuteY(dragGhost.minutes),
                height:
                  minuteY(
                    dragGhost.minutes +
                      Math.round(
                        (new Date(dragGhost.event.endUtc).getTime() - new Date(dragGhost.event.startUtc).getTime()) /
                          60_000,
                      ),
                  ) - minuteY(dragGhost.minutes),
              }}
            />
          ) : null}
          {timed.map((event) => (
            <DraggableEventBlock
              key={`${event.id}-${event.occurrenceStartUtc}`}
              event={event}
              timeZone={timeZone}
              dayIndex={0}
              columnRef={columnRef}
              onPointerDown={onPointerDown}
              onSelect={onSelect}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function WorkingHoursShade({ timeZone }: { timeZone: string }) {
  const [now, setNow] = React.useState<Date | null>(null);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- client clock
    setNow(new Date());
  }, []);
  if (!now) return null;
  const weekend = [0, 6].includes(localParts(now, timeZone).weekday);
  if (weekend) return null;
  return (
    <div
      className="pointer-events-none absolute inset-x-0 bg-brand-50/20"
      style={{ top: minuteY(WORKING_START), height: minuteY(WORKING_END) - minuteY(WORKING_START) }}
      aria-hidden="true"
    />
  );
}

/* ─── Week view ───────────────────────────────────────────────────────────── */

function WeekView({
  anchor,
  weekDays,
  timeZone,
  eventsOn,
  onSelect,
  onPointerMove,
  onPointerUp,
  dragGhost,
}: {
  anchor: Date | null;
  weekDays: Date[];
  timeZone: string;
  eventsOn: (day: Date) => CalendarEventView[];
  onSelect: (event: CalendarEventView) => void;
  onPointerMove: (event: React.PointerEvent, column: HTMLElement) => void;
  onPointerUp: (dayIndex: number) => void;
  dragGhost: { event: CalendarEventView; dayIndex: number; minutes: number } | null;
}) {
  const todayKey = dayKeyInZone(new Date(), timeZone);
  if (!anchor || weekDays.length === 0) return <Skeleton className="h-[600px] w-full rounded-xl" />;

  return (
    <div className="overflow-hidden rounded-xl border bg-background">
      <div className="grid border-b" style={{ gridTemplateColumns: "3.5rem repeat(7, minmax(0, 1fr))" }}>
        <div aria-hidden="true" />
        {weekDays.map((day) => {
          const key = dayKeyInZone(day, timeZone);
          const isToday = key === todayKey;
          return (
            <div key={key} className="border-l px-2 py-2 text-center">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-subtle-foreground">
                {formatInZone(day, timeZone, { weekday: "short" })}
              </p>
              <p
                className={cn(
                  "mx-auto mt-0.5 flex size-7 items-center justify-center rounded-full text-sm font-semibold tabular-nums",
                  isToday ? "bg-brand-600 text-white" : "text-foreground",
                )}
              >
                {formatInZone(day, timeZone, { day: "numeric" })}
              </p>
            </div>
          );
        })}
      </div>
      <div className="grid" style={{ gridTemplateColumns: "3.5rem repeat(7, minmax(0, 1fr))" }}>
        <HourGutter timeZone={timeZone} />
        {weekDays.map((day, dayIndex) => {
          const key = dayKeyInZone(day, timeZone);
          const dayEvents = eventsOn(day).filter((event) => !event.isAllDay);
          return (
            <div
              key={key}
              className={cn("relative min-h-0 border-l", key === todayKey && "bg-brand-50/20")}
              onPointerMove={(event) => onPointerMove(event, event.currentTarget)}
              onPointerUp={() => onPointerUp(dayIndex)}
              onPointerCancel={() => onPointerUp(dayIndex)}
            >
              <DayGridLines className="inset-0" />
              {key === todayKey ? <NowIndicator timeZone={timeZone} /> : null}
              {dragGhost && dragGhost.dayIndex === dayIndex ? (
                <div
                  className="pointer-events-none absolute inset-x-1 z-30 rounded-md border-2 border-dashed border-brand-400 bg-brand-100/60"
                  style={{
                    top: minuteY(dragGhost.minutes),
                    height: minuteY(dragGhost.minutes + 30) - minuteY(dragGhost.minutes),
                  }}
                />
              ) : null}
              <EventBlocks events={dayEvents} timeZone={timeZone} calendarId={null} onEventClick={onSelect} compact />
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Month view ──────────────────────────────────────────────────────────── */

function MonthView({
  anchor,
  timeZone,
  events,
  onSelect,
  onCreateOn,
}: {
  anchor: Date | null;
  timeZone: string;
  events: CalendarEventView[];
  onSelect: (event: CalendarEventView) => void;
  onCreateOn: (day: Date) => void;
}) {
  if (!anchor) return <Skeleton className="h-[600px] w-full rounded-xl" />;

  const parts = localParts(anchor, timeZone);
  const firstOfMonth = zonedTimeToUtc({ year: parts.year, month: parts.month, day: 1, hour: 12, minute: 0 }, timeZone);
  const firstParts = localParts(firstOfMonth, timeZone);
  const shift = firstParts.weekday === 0 ? 6 : firstParts.weekday - 1;
  const gridStart = addDaysInZone(firstOfMonth, -shift, timeZone);
  const todayKey = dayKeyInZone(new Date(), timeZone);

  const byDay = new Map<string, CalendarEventView[]>();
  for (const event of events) {
    const key = dayKeyInZone(new Date(event.startUtc), timeZone);
    const list = byDay.get(key) ?? [];
    list.push(event);
    byDay.set(key, list);
  }

  return (
    <div className="overflow-hidden rounded-xl border bg-background">
      <div className="grid grid-cols-7 border-b bg-surface/60">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label) => (
          <div key={label} className="px-2 py-2 text-center text-[11px] font-semibold uppercase tracking-wider text-subtle-foreground">
            {label}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {Array.from({ length: 42 }, (_, index) => {
          const day = addDaysInZone(gridStart, index, timeZone);
          const key = dayKeyInZone(day, timeZone);
          const inMonth = localParts(day, timeZone).month === parts.month;
          const isToday = key === todayKey;
          const dayEvents = (byDay.get(key) ?? []).sort((a, b) => a.startUtc.localeCompare(b.startUtc));
          return (
            <div
              key={key}
              className={cn(
                "min-h-24 border-b border-r p-1.5 transition-colors sm:min-h-28",
                inMonth ? "bg-background" : "bg-surface/40",
                isToday && "bg-brand-50/30",
              )}
            >
              <button
                type="button"
                onClick={() => onCreateOn(day)}
                className="flex size-6 items-center justify-center rounded-md text-xs font-medium tabular-nums text-foreground hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                aria-label={`Open ${formatInZone(day, timeZone, { dateStyle: "full" })}`}
              >
                {formatInZone(day, timeZone, { day: "numeric" })}
              </button>
              <div className="mt-1 space-y-0.5">
                {dayEvents.slice(0, 2).map((event) => (
                  <button
                    key={`${event.id}-${event.occurrenceStartUtc}`}
                    type="button"
                    onClick={() => onSelect(event)}
                    className={cn(
                      "block w-full truncate rounded px-1.5 py-0.5 text-left text-[11px] font-medium transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                      event.status === "cancelled"
                        ? "text-subtle-foreground line-through"
                        : event.isDevelopment
                          ? "bg-surface text-brand-800"
                          : "bg-brand-50 text-brand-800",
                    )}
                    title={event.title}
                  >
                    {!event.isAllDay ? `${formatInZone(new Date(event.startUtc), timeZone, { hour: "numeric", minute: "2-digit" })} ` : ""}
                    {event.title}
                  </button>
                ))}
                {dayEvents.length > 2 ? (
                  <p className="px-1.5 text-[11px] font-medium text-subtle-foreground">+{dayEvents.length - 2} more</p>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── Agenda view ─────────────────────────────────────────────────────────── */

function AgendaView({
  groups,
  timeZone,
  onSelect,
}: {
  groups: { key: string; label: string; isToday: boolean; events: CalendarEventView[] }[];
  timeZone: string;
  onSelect: (event: CalendarEventView) => void;
}) {
  if (groups.length === 0) {
    return (
      <div className="rounded-xl border bg-background">
        <EmptyState
          icon={ListTodo}
          title="Nothing scheduled ahead"
          description="Create an event or share your booking page — upcoming meetings appear here grouped by day."
        />
      </div>
    );
  }
  return (
    <div className="space-y-5">
      {groups.map((group) => (
        <section key={group.key} aria-label={group.label}>
          <h2 className={cn("text-sm font-semibold", group.isToday ? "text-brand-700" : "text-foreground")}>
            {group.label}
            {group.isToday ? " · Today" : ""}
          </h2>
          <ul className="mt-2 divide-y overflow-hidden rounded-xl border bg-background">
            {group.events.map((event) => (
              <li key={`${event.id}-${event.occurrenceStartUtc}`}>
                <button
                  type="button"
                  onClick={() => onSelect(event)}
                  className="flex w-full items-start gap-4 px-4 py-3 text-left transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60"
                >
                  <span className="w-20 shrink-0 text-sm tabular-nums text-muted-foreground">
                    {event.isAllDay ? "All day" : formatInZone(new Date(event.startUtc), timeZone, { hour: "numeric", minute: "2-digit" })}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className={cn("text-sm font-medium", event.status === "cancelled" ? "text-subtle-foreground line-through" : "text-foreground")}>
                        {event.title}
                      </span>
                      {event.isDevelopment ? <Badge variant="outline">Dev</Badge> : null}
                      {event.bookingId ? <Badge variant="outline">Booked</Badge> : null}
                    </span>
                    <span className="mt-0.5 block truncate text-xs text-subtle-foreground">
                      {MEETING_KIND_LABELS[event.meetingKind]}
                      {event.participants.filter((participant) => participant.role !== "organizer").length > 0
                        ? ` · ${event.participants.filter((participant) => participant.role !== "organizer").map((participant) => participant.name).slice(0, 3).join(", ")}`
                        : ""}
                      {event.location ? ` · ${event.location}` : ""}
                    </span>
                  </span>
                  <span className="shrink-0 text-xs text-subtle-foreground">
                    {Math.round((new Date(event.endUtc).getTime() - new Date(event.startUtc).getTime()) / 60_000)}m
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/* ─── Mini-calendar ───────────────────────────────────────────────────────── */

function MiniCalendar({
  anchor,
  timeZone,
  view,
  onPick,
  events,
}: {
  anchor: Date | null;
  timeZone: string;
  view: CalendarViewMode;
  onPick: (day: Date) => void;
  events: CalendarEventView[];
}) {
  const [monthCursor, setMonthCursor] = React.useState<Date | null>(null);
  React.useEffect(() => {
    if (!anchor) return;
    const timer = window.setTimeout(() => setMonthCursor(anchor), 0);
    return () => window.clearTimeout(timer);
  }, [anchor]);
  if (!anchor || !monthCursor) return <Skeleton className="h-64 w-full rounded-2xl" />;

  const parts = localParts(monthCursor, timeZone);
  const firstOfMonth = zonedTimeToUtc({ year: parts.year, month: parts.month, day: 1, hour: 12, minute: 0 }, timeZone);
  const firstParts = localParts(firstOfMonth, timeZone);
  const shift = firstParts.weekday === 0 ? 6 : firstParts.weekday - 1;
  const gridStart = addDaysInZone(firstOfMonth, -shift, timeZone);
  const todayKey = dayKeyInZone(new Date(), timeZone);
  const anchorKey = dayKeyInZone(anchor, timeZone);
  const busyKeys = new Set(events.map((event) => dayKeyInZone(new Date(event.startUtc), timeZone)));

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm">{formatInZone(monthCursor, timeZone, { month: "long", year: "numeric" })}</CardTitle>
          <div className="flex gap-0.5">
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Previous month"
              onClick={() => {
                const p = localParts(monthCursor, timeZone);
                const next = new Date(Date.UTC(p.year, p.month - 2, 1, 12));
                setMonthCursor(zonedTimeToUtc({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: 1, hour: 12, minute: 0 }, timeZone));
              }}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Next month"
              onClick={() => {
                const p = localParts(monthCursor, timeZone);
                const next = new Date(Date.UTC(p.year, p.month, 1, 12));
                setMonthCursor(zonedTimeToUtc({ year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: 1, hour: 12, minute: 0 }, timeZone));
              }}
            >
              <ChevronRight />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-7 gap-y-0.5 text-center">
          {["M", "T", "W", "T", "F", "S", "S"].map((label, index) => (
            <span key={`${label}-${index}`} className="pb-1 text-[10px] font-semibold uppercase text-subtle-foreground" aria-hidden="true">
              {label}
            </span>
          ))}
          {Array.from({ length: 42 }, (_, index) => {
            const day = addDaysInZone(gridStart, index, timeZone);
            const key = dayKeyInZone(day, timeZone);
            const inMonth = localParts(day, timeZone).month === parts.month;
            const isToday = key === todayKey;
            const isAnchor = key === anchorKey && view !== "month";
            return (
              <button
                key={key}
                type="button"
                onClick={() => onPick(day)}
                className={cn(
                  "relative mx-auto flex size-8 items-center justify-center rounded-md text-xs font-medium tabular-nums transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                  inMonth ? "text-foreground hover:bg-surface" : "text-subtle-foreground/50",
                  isAnchor && "bg-brand-600 text-white hover:bg-brand-700",
                  isToday && !isAnchor && "bg-brand-100 font-semibold text-brand-800",
                )}
                aria-label={formatInZone(day, timeZone, { dateStyle: "full" })}
                aria-current={isToday ? "date" : undefined}
              >
                {formatInZone(day, timeZone, { day: "numeric" })}
                {busyKeys.has(key) && inMonth ? (
                  <span className={cn("absolute bottom-0.5 size-1 rounded-full", isAnchor ? "bg-white" : "bg-brand-500")} aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      </CardContent>
    </Card>
  );
}

/* ─── Quick links (booking page, timezone) ───────────────────────────────── */

function QuickLinks({ displayTimeZone }: { displayTimeZone: string }) {
  const [slug, setSlug] = React.useState<string | null>(null);
  const [loadingSlug, setLoadingSlug] = React.useState(true);
  React.useEffect(() => {
    let active = true;
    fetch("/api/calendar/booking-profile")
      .then((response) => response.json() as Promise<{ ok: boolean; slug?: string }>)
      .then((data) => {
        if (active) setSlug(data.slug ?? null);
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setLoadingSlug(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <Card>
      <CardContent className="space-y-3 pt-5">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Globe2 className="size-4 text-subtle-foreground" aria-hidden="true" />
          <span>
            Times shown in <span className="font-medium text-foreground">{displayTimeZone.replace(/_/g, " ")}</span>
          </span>
        </div>
        {loadingSlug ? (
          <div className="flex items-center gap-2 text-sm text-subtle-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Loading booking page…
          </div>
        ) : slug ? (
          <div className="flex items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate text-muted-foreground">
              Public page: <span className="font-medium text-foreground">/book/{slug}</span>
            </span>
            <Link
              href={`/book/${slug}`}
              className="shrink-0 font-medium text-brand-600 underline-offset-4 hover:underline"
              target="_blank"
            >
              Open
            </Link>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Set up your booking page in{" "}
            <Link href="/settings/scheduling" className="font-medium text-brand-600 underline-offset-4 hover:underline">
              Scheduling settings
            </Link>
            .
          </p>
        )}
        <p className="flex items-center gap-2 border-t pt-3 text-xs text-subtle-foreground">
          <Clock className="size-3.5" aria-hidden="true" />
          Keyboard: ←/→ navigate · T today · D/W/M/A views · C create
        </p>
      </CardContent>
    </Card>
  );
}

/* ─── Draggable block wrapper ────────────────────────────────────────────── */

function DraggableEventBlock({
  event,
  timeZone,
  dayIndex,
  columnRef,
  onPointerDown,
  onSelect,
}: {
  event: CalendarEventView;
  timeZone: string;
  dayIndex: number;
  columnRef: React.RefObject<HTMLDivElement | null>;
  onPointerDown: (event: React.PointerEvent, view: CalendarEventView, dayIndex: number, column: HTMLElement) => void;
  onSelect: (event: CalendarEventView) => void;
}) {
  const start = minutesOfDayInZone(new Date(event.startUtc), timeZone);
  const durationMinutes = Math.round((new Date(event.endUtc).getTime() - new Date(event.startUtc).getTime()) / 60_000);
  const height = Math.max((durationMinutes / 60) * HOUR_HEIGHT, 20);
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`${event.title}, ${formatInZone(new Date(event.startUtc), timeZone, { hour: "numeric", minute: "2-digit" })}. Press Enter for details.`}
      onPointerDown={(pointerEvent) => {
        if (columnRef.current) onPointerDown(pointerEvent, event, dayIndex, columnRef.current);
      }}
      onClick={(clickEvent) => {
        if ((clickEvent.detail as number) > 0 && !clickEvent.defaultPrevented) onSelect(event);
      }}
      onKeyDown={(keyEvent) => {
        if (keyEvent.key === "Enter" || keyEvent.key === " ") {
          keyEvent.preventDefault();
          onSelect(event);
        }
      }}
      className={cn(
        "absolute inset-x-1 z-10 cursor-grab overflow-hidden rounded-md border px-2 py-1 text-left transition-shadow active:cursor-grabbing focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
        event.status === "cancelled"
          ? "border-border bg-surface/80 text-subtle-foreground line-through"
          : event.status === "tentative"
            ? "border-dashed border-brand-300 bg-brand-50/70 text-brand-900 hover:shadow-sm"
            : "border-brand-200 bg-brand-50 text-brand-900 hover:shadow-sm",
      )}
      style={{ top: minuteY(start), height }}
    >
      <span className="block truncate text-[12px] font-semibold leading-4">{event.title}</span>
      <span className="block truncate text-[11px] leading-4 text-brand-700/80">
        {formatInZone(new Date(event.startUtc), timeZone, { hour: "numeric", minute: "2-digit" })}
        {event.isRecurring ? " · repeats" : ""}
        {event.isDevelopment ? " · Dev" : ""}
      </span>
    </div>
  );
}
