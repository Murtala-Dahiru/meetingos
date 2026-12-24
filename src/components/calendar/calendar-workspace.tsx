"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, Globe, PanelLeft, Plus, Search, Wand2 } from "lucide-react";
import {
  adoptTimeZoneAction,
  connectDevCalendarAction,
  createEventAction,
  disconnectCalendarAction,
  duplicateEventAction,
  endEventAction,
  resolveSyncIssueAction,
  setRsvpAction,
  syncCalendarNowAction,
  updateCalendarAction,
  updateEventAction,
} from "@/app/(app)/calendar/actions";
import { useMediaQuery } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Drawer, DrawerDescription, DrawerTitle } from "@/components/ui/drawer";
import { PlainSelect } from "./event-editor";
import { SegmentedControl } from "@/components/ui/segmented";
import { Tooltip } from "@/components/ui/tooltip";
import { useToast } from "@/components/ui/toast";
import { addMonths, dayRange, eventDays, eventKey, monthDays, weekStart } from "@/lib/calendar/layout";
import type { CalendarEventView, CalendarListEntry, CalendarViewMode } from "@/lib/calendar/model";
import { browserTimeZone, dayKeyInZone, dayKeyMinuteToUtc, minutesOfDayInZone, offsetLabel, shiftDayKey } from "@/lib/calendar/tz";
import { usePreferences } from "@/lib/preferences";
import type { ConflictOption } from "@/lib/server/calendar/assistant";
import type { EventScope } from "@/lib/server/calendar/operations";
import type { CalendarAccountView } from "@/lib/server/calendar/queries";
import type { CalendarFeed, CalendarSettings } from "@/lib/server/calendar/workspace";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";
import { fetchEvent, fetchMatchingEvents } from "./api";
import { AgendaView } from "./agenda-view";
import { ChangeDialog, type ChangeQuestion } from "./change-dialog";
import { EventDetails } from "./event-details";
import { EventEditor, type EditorState } from "./event-editor";
import { changedFields, fitsSingle, formOf, newForm, toInput, type EventForm } from "./event-form";
import { dayText, timeRange, zoneName, type Clock } from "./format";
import { MonthView } from "./month-view";
import { Planner, type PlannedMeeting } from "./planner";
import { INTERNAL, Sidebar } from "./sidebar";
import { TimeGrid, type TimeChange } from "./time-grid";

const AGENDA_DAYS = 30;
const VIEWS: { value: CalendarViewMode; label: string }[] = [
  { value: "day", label: "Day" },
  { value: "week", label: "Week" },
  { value: "month", label: "Month" },
  { value: "agenda", label: "Agenda" },
];
const HIDDEN_KEY = "meetingos.calendar.hide-internal";
const OFFLINE = "Couldn't reach MeetingOS. Check your connection and try again.";
const PROVIDER_LABEL: Record<string, string> = { google: "Google Calendar", outlook: "Outlook" };

const CONNECT_NOTICE: Record<string, { title: string; description?: string; variant: "success" | "danger" | "info" }> = {
  connected: { title: "Calendar connected", description: "Your events are being read now.", variant: "success" },
  denied: { title: "Access wasn't granted", description: "Nothing was connected.", variant: "info" },
  expired: { title: "That took too long", description: "Start connecting again.", variant: "danger" },
  permissions: { title: "Calendar access is missing", description: "Allow calendar access on the consent page to connect.", variant: "danger" },
  "wrong-account": { title: "That's a different account", description: "Sign in with the account you're reconnecting.", variant: "danger" },
  failed: { title: "The calendar couldn't be connected", description: "Try again in a moment.", variant: "danger" },
};

export interface OpenRequest {
  event: CalendarEventView | null;
  /** The link named an event that no longer exists. */
  missing: boolean;
  create: { title: string; guest: string | null; dayKey: string | null } | null;
  connect: { result: string; provider: string | null } | null;
}

/** `updateEvent` identifies a date of a series by its original start. */
const occurrenceOf = (event: CalendarEventView) => (event.isRecurring && !event.isProviderInstance ? event.occurrenceStartUtc : null);
const guestsOf = (event: CalendarEventView) => event.participants.filter((person) => person.role !== "organizer");

export function CalendarWorkspace({
  settings,
  initialFeed,
  initialWindow,
  initialAnchor,
  initialView,
  openRequest,
  nowIso,
}: {
  settings: CalendarSettings;
  initialFeed: CalendarFeed;
  initialWindow: { start: string; end: string };
  initialAnchor: string;
  initialView: CalendarViewMode | null;
  openRequest: OpenRequest;
  nowIso: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const { preferences } = usePreferences();
  const phone = useMediaQuery("(max-width: 767px)");
  const wide = useMediaQuery("(min-width: 1024px)");
  const roomForPlanner = useMediaQuery("(min-width: 1440px)");
  const roomForZone = useMediaQuery("(min-width: 1240px)");
  const weekStartsOn = preferences.weekStart === "sunday" ? 0 : 1;
  const zone = settings.timeZone;
  const clock = React.useMemo<Clock>(() => ({ zone, hour12: preferences.timeFormat !== "24h" }), [zone, preferences.timeFormat]);

  const [pickedView, setPickedView] = React.useState<CalendarViewMode | null>(initialView);
  // Seven columns don't fit a phone: without a choice it opens on the day.
  const view: CalendarViewMode = pickedView ?? (phone && settings.defaultView === "week" ? "day" : settings.defaultView);
  const [anchor, setAnchor] = React.useState(initialAnchor);
  const [now, setNow] = React.useState(() => new Date(nowIso));
  const [feed, setFeed] = React.useState(initialFeed);
  const [span, setSpan] = React.useState(initialWindow);
  const [stale, setStale] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  const [overrides, setOverrides] = React.useState<Map<string, { startUtc: string; endUtc: string }>>(new Map());
  const [hideInternal, setHideInternal] = React.useState(false);
  const [visibility, setVisibility] = React.useState<Map<string, boolean>>(new Map());
  const [selected, setSelected] = React.useState<CalendarEventView | null>(openRequest.event);
  const [editor, setEditor] = React.useState<EditorState | null>(() =>
    openRequest.create ? { event: null, form: createForm(openRequest.create) } : null,
  );
  const [saving, setSaving] = React.useState(false);
  const [editorError, setEditorError] = React.useState<string | null>(null);
  const [question, setQuestion] = React.useState<ChangeQuestion | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const [disconnecting, setDisconnecting] = React.useState<CalendarAccountView | null>(null);
  const [searching, setSearching] = React.useState(false);
  const [sideOpen, setSideOpen] = React.useState(false);
  const [planning, setPlanning] = React.useState(false);

  function createForm(request: NonNullable<OpenRequest["create"]>): EventForm {
    const form = newForm(nextSlot(request.dayKey ?? initialAnchor), formDefaults());
    return { ...form, title: request.title, guests: request.guest ? [{ emailAddress: request.guest, optional: false }] : [] };
  }
  function formDefaults() {
    const calendarId = feed.calendars.some((calendar) => calendar.id === settings.defaultCalendarId && calendar.isWritable) ? settings.defaultCalendarId : null;
    return { timeZone: zone, reminders: settings.defaultReminders, calendarId };
  }
  /** The next half hour today, or the start of the working day. */
  function nextSlot(dayKey: string) {
    const current = new Date();
    const isToday = dayKey === dayKeyInZone(current, zone);
    const minute = isToday ? Math.min(23 * 60, Math.ceil((minutesOfDayInZone(current, zone) + 1) / 30) * 30) : 9 * 60;
    const startUtc = dayKeyMinuteToUtc(dayKey, minute, zone);
    return { startUtc, endUtc: new Date(startUtc.getTime() + settings.defaultDurationMinutes * 60_000) };
  }

  /* ─── Data ──────────────────────────────────────────────────────────────── */

  const month = anchor.slice(0, 7);
  const wanted = React.useMemo(
    () => ({
      start: dayKeyMinuteToUtc(shiftDayKey(`${month}-01`, -14), 0, zone).toISOString(),
      end: dayKeyMinuteToUtc(shiftDayKey(addMonths(`${month}-01`, 1), 38), 0, zone).toISOString(),
    }),
    [month, zone],
  );
  const latest = React.useRef(0);
  /** Moves the server hasn't confirmed yet; a read started before that is older than they are. */
  const unsavedMoves = React.useRef(new Set<string>());
  const load = React.useCallback(async () => {
    const run = ++latest.current;
    const unsaved = new Set(unsavedMoves.current);
    try {
      const response = await fetch(`/api/calendar/range?start=${encodeURIComponent(wanted.start)}&end=${encodeURIComponent(wanted.end)}`, { cache: "no-store" });
      const data = (await response.json()) as ({ ok: true } & CalendarFeed) | { ok: false; message: string };
      if (run !== latest.current) return;
      if (!data.ok) {
        setStale(data.message);
        return;
      }
      setFeed(data);
      setSpan(wanted);
      setStale(null);
      setOverrides((map) => (map.size ? new Map([...map].filter(([key]) => unsaved.has(key) || unsavedMoves.current.has(key))) : map));
    } catch {
      if (run === latest.current) setStale("You're offline. This may be out of date.");
    }
  }, [wanted]);

  const covered = span.start === wanted.start && span.end === wanted.end;
  React.useEffect(() => {
    if (covered) return;
    // Paging quickly through months only loads the one it stops at.
    const timer = window.setTimeout(() => void load(), 120);
    return () => window.clearTimeout(timer);
  }, [covered, load]);

  React.useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setNow(new Date());
    }, 30_000);
    const poll = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 60_000);
    const onFocus = () => {
      setNow(new Date());
      void load();
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(poll);
      window.removeEventListener("focus", onFocus);
    };
  }, [load]);

  async function changed() {
    setVersion((value) => value + 1);
    await load();
  }

  // First visit: use this device's zone, and say so in the header.
  React.useEffect(() => {
    if (settings.timeZoneSet) return;
    void adoptTimeZoneAction(browserTimeZone()).then(() => router.refresh());
  }, [settings.timeZoneSet, router]);

  const greeted = React.useRef(false);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setHideInternal(window.localStorage.getItem(HIDDEN_KEY) === "1");
    if (greeted.current) return;
    greeted.current = true;
    if (openRequest.connect) {
      const notice = CONNECT_NOTICE[openRequest.connect.result] ?? CONNECT_NOTICE.failed!;
      toast({ ...notice });
    }
    if (openRequest.missing) toast({ title: "That event isn't available", description: "It was deleted, or you no longer have access.", variant: "info" });
  }, [openRequest, toast]);

  // Keep the address in step, so a reload or a shared bookmark returns here.
  React.useEffect(() => {
    const query = new URLSearchParams({ view, date: anchor });
    window.history.replaceState(null, "", `/calendar?${query}`);
  }, [view, anchor]);

  /* ─── What is shown ─────────────────────────────────────────────────────── */

  const hidden = React.useMemo(() => {
    const set = new Set<string>();
    if (hideInternal) set.add(INTERNAL);
    for (const calendar of feed.calendars) if (calendar.id && (visibility.get(calendar.id) ?? calendar.isHidden)) set.add(calendar.id);
    return set;
  }, [feed.calendars, visibility, hideInternal]);

  const events = React.useMemo(
    () =>
      feed.occurrences
        .filter((event) => event.access === "guest" || !hidden.has(event.calendarId ?? INTERNAL))
        .map((event) => {
          const times = overrides.get(eventKey(event));
          return times ? { ...event, ...times } : event;
        }),
    [feed.occurrences, hidden, overrides],
  );
  const busyKeys = React.useMemo(() => new Set(overrides.keys()), [overrides]);
  const daysWithEvents = React.useMemo(() => {
    const set = new Set<string>();
    for (const event of events) {
      const { startKey, endKey } = eventDays(event, zone);
      for (let day = startKey; day < endKey && set.size < 400; day = shiftDayKey(day, 1)) set.add(day);
    }
    return set;
  }, [events, zone]);

  const days = React.useMemo(() => {
    if (view === "day") return [anchor];
    if (view === "week") return dayRange(weekStart(anchor, weekStartsOn), 7);
    if (view === "month") return monthDays(anchor, weekStartsOn);
    return dayRange(anchor, AGENDA_DAYS);
  }, [view, anchor, weekStartsOn]);

  const title = (() => {
    if (view === "month") return dayText(anchor, { month: wide ? "long" : "short", year: "numeric" });
    if (view === "day") return dayText(anchor, phone ? { month: "short", day: "numeric" } : !wide ? { weekday: "short", month: "short", day: "numeric" } : { weekday: "long", month: "long", day: "numeric", year: "numeric" });
    const [first, last] = [days[0]!, days[days.length - 1]!];
    const short = wide ? "long" : "short";
    if (first.slice(0, 7) === last.slice(0, 7)) return dayText(first, { month: short, year: "numeric" });
    const sameYear = first.slice(0, 4) === last.slice(0, 4);
    if (!wide) return `${dayText(first, { month: "short" })} – ${dayText(last, { month: "short" })}`;
    return `${dayText(first, { month: "short", ...(sameYear ? {} : { year: "numeric" }) })} – ${dayText(last, { month: "short", year: "numeric" })}`;
  })();

  const today = dayKeyInZone(now, zone);
  const step = React.useCallback(
    (direction: 1 | -1) =>
      setAnchor((day) => (view === "month" ? addMonths(day, direction) : shiftDayKey(day, direction * (view === "day" ? 1 : view === "week" ? 7 : AGENDA_DAYS)))),
    [view],
  );
  const openDay = (day: string) => {
    setAnchor(day);
    if (!(phone && view === "month")) setPickedView("day");
  };

  /* ─── Opening and creating ──────────────────────────────────────────────── */

  const startCreate = React.useCallback(
    (slot: { startUtc: Date; endUtc: Date; isAllDay?: boolean }, extra: Partial<EventForm> = {}) => {
      setEditorError(null);
      setEditor({ event: null, form: { ...newForm(slot, formDefaults()), ...extra } });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [zone, settings, feed.calendars],
  );
  const createOn = (day: string) => startCreate(nextSlot(day));

  function plan(meeting: PlannedMeeting) {
    if (!roomForPlanner) setPlanning(false);
    startCreate(
      { startUtc: new Date(meeting.startUtc), endUtc: new Date(meeting.endUtc) },
      { title: meeting.title, guests: meeting.people.map((person) => ({ ...person, optional: false })) },
    );
  }

  // Shortcuts, unless something is open or being typed into.
  const layered = Boolean(editor || selected || question || searching || disconnecting || sideOpen);
  React.useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (layered || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      if (target.closest("input, textarea, select, [contenteditable], [role=dialog], [role=menu]")) return;
      const run: Record<string, () => void> = {
        t: () => setAnchor(dayKeyInZone(new Date(), zone)),
        n: () => startCreate(nextSlot(anchor)),
        d: () => setPickedView("day"),
        w: () => setPickedView("week"),
        m: () => setPickedView("month"),
        a: () => setPickedView("agenda"),
        j: () => step(1),
        k: () => step(-1),
        "/": () => setSearching(true),
      };
      const action = run[event.key];
      if (!action) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layered, step, startCreate, anchor, zone]);

  /* ─── Changing ──────────────────────────────────────────────────────────── */

  const calendarOf = (event: CalendarEventView) => feed.calendars.find((calendar) => calendar.id === event.calendarId);
  /** Whether guests of an event can be told, and how many know about it. */
  function notifyFor(event: CalendarEventView): ChangeQuestion["notify"] {
    const invited = event.bookingId ? guestsOf(event) : guestsOf(event).filter((person) => person.inviteStatus !== "none");
    if (invited.length === 0) return undefined;
    const provider = calendarOf(event)?.accountProvider;
    return { count: invited.length, possible: provider === "google" || provider === "outlook" || settings.canMail };
  }
  const warn = (warnings: string[]) => {
    if (warnings.length) toast({ title: "Saved, with a note", description: warnings.join(" "), variant: "info" });
  };

  async function applyTimes(change: TimeChange, choice: { scope: EventScope; notify: boolean }, undoable: boolean) {
    const { event, startUtc, endUtc } = change;
    const key = eventKey(event);
    setQuestion(null);
    unsavedMoves.current.add(key);
    setOverrides((map) => new Map(map).set(key, { startUtc, endUtc }));
    const result = await updateEventAction(event.id, occurrenceOf(event), choice.scope, { startUtc, endUtc }, { sendInvitations: choice.notify }).catch(() => ({ ok: false as const, message: OFFLINE }));
    unsavedMoves.current.delete(key);
    if (!result.ok) {
      setOverrides((map) => {
        const next = new Map(map);
        next.delete(key);
        return next;
      });
      toast({ title: `${event.title} wasn't changed`, description: result.message, variant: "danger" });
      return;
    }
    toast({
      title: `${event.title} is now ${dayText(dayKeyInZone(new Date(startUtc), zone), { weekday: "short", month: "short", day: "numeric" })}, ${timeRange(change, clock)}`,
      description: result.warnings.join(" ") || undefined,
      variant: result.warnings.length ? "info" : "success",
      action: undoable
        ? { label: "Undo", onClick: () => void applyTimes({ event: { ...event, startUtc, endUtc }, startUtc: event.startUtc, endUtc: event.endUtc }, choice, false) }
        : undefined,
    });
    await changed();
  }

  function requestTimes(change: TimeChange) {
    const { event } = change;
    const notify = notifyFor(event);
    if (!event.isRecurring && !notify) {
      void applyTimes(change, { scope: "all", notify: false }, true);
      return;
    }
    setQuestion({
      title: `Move ${event.title}?`,
      description: `${dayText(dayKeyInZone(new Date(change.startUtc), zone), { weekday: "long", month: "long", day: "numeric" })}, ${timeRange(change, clock)}`,
      scopes: occurrenceOf(event) ? { singleAllowed: true } : undefined,
      notify,
      confirmLabel: "Move",
      onConfirm: (choice) => void applyTimes(change, choice, false),
    });
  }

  function save(form: EventForm, sendInvitations: boolean) {
    if (!editor) return;
    const { event } = editor;
    if (event === null) {
      void (async () => {
        setSaving(true);
        setEditorError(null);
        const result = await createEventAction({ ...toInput(form), sendInvitations }).catch(() => ({ ok: false as const, message: OFFLINE }));
        setSaving(false);
        if (!result.ok) {
          setEditorError(result.message);
          return;
        }
        setEditor(null);
        setAnchor(form.date);
        const sent = result.invitationsSent;
        toast({
          title: "Event created",
          description: [sent > 0 ? `${sent} invitation${sent === 1 ? "" : "s"} sent.` : "", ...result.warnings].filter(Boolean).join(" ") || undefined,
          variant: result.warnings.length ? "info" : "success",
        });
        await changed();
      })();
      return;
    }
    const patch = changedFields(editor.form, form);
    const notify = notifyFor(event);
    const apply = async (choice: { scope: EventScope; notify: boolean }) => {
      setSaving(true);
      setEditorError(null);
      const result = await updateEventAction(event.id, occurrenceOf(event), choice.scope, patch, { sendInvitations: choice.notify }).catch(() => ({ ok: false as const, message: OFFLINE }));
      setSaving(false);
      setQuestion(null);
      if (!result.ok) {
        setEditorError(result.message);
        return;
      }
      setEditor(null);
      setSelected(null);
      if (result.warnings.length) warn(result.warnings);
      else toast({ title: "Changes saved", variant: "success" });
      await changed();
    };
    if (!occurrenceOf(event) && !notify) {
      void apply({ scope: "all", notify: false });
      return;
    }
    setQuestion({
      title: "Save changes",
      scopes: occurrenceOf(event) ? { singleAllowed: fitsSingle(patch) } : undefined,
      notify,
      confirmLabel: "Save changes",
      onConfirm: (choice) => void apply(choice),
    });
  }

  function askEnd(event: CalendarEventView, mode: "cancel" | "delete") {
    const recurring = occurrenceOf(event) !== null;
    setQuestion({
      title: mode === "cancel" ? `Cancel ${event.title}?` : `Delete ${event.title}?`,
      description: mode === "cancel" ? "It leaves the calendar. Its workspace and notes are kept." : recurring ? "Deleted dates can't be restored." : "This can't be undone.",
      scopes: recurring ? { singleAllowed: true } : undefined,
      notify: notifyFor(event),
      confirmLabel: mode === "cancel" ? "Cancel event" : "Delete",
      tone: "danger",
      onConfirm: (choice) =>
        void (async () => {
          setSaving(true);
          const result = await endEventAction(mode, event.id, occurrenceOf(event), choice.scope, choice.notify).catch(() => ({ ok: false as const, message: OFFLINE }));
          setSaving(false);
          setQuestion(null);
          if (!result.ok) {
            toast({ title: mode === "cancel" ? "The event wasn't cancelled" : "The event wasn't deleted", description: result.message, variant: "danger" });
            return;
          }
          setSelected(null);
          if (result.warnings.length) warn(result.warnings);
          else toast({ title: mode === "cancel" ? "Event cancelled" : "Event deleted", variant: "success" });
          await changed();
        })(),
    });
  }

  /** Runs a small action on the open event and shows its new state. */
  async function onSelected(label: string, run: () => Promise<{ ok: true } | { ok: false; message: string }>, done?: string) {
    if (!selected) return;
    setBusy(label);
    const result = await run().catch(() => ({ ok: false as const, message: OFFLINE }));
    if (!result.ok) toast({ title: "That didn't work", description: result.message, variant: "danger" });
    else if (done) toast({ title: done, variant: "success" });
    const fresh = await fetchEvent(selected.id, selected.isRecurring ? selected.occurrenceStartUtc : null).catch(() => null);
    setBusy(null);
    if (fresh) setSelected((current) => (current && current.id === fresh.id ? fresh : current));
    await changed();
  }

  function applyOption(option: ConflictOption) {
    if (option.kind === "decline") {
      setQuestion({
        title: `Decline ${option.title}?`,
        description: "The organizer sees your reply.",
        confirmLabel: "Decline",
        onConfirm: () =>
          void (async () => {
            setSaving(true);
            const result = await setRsvpAction(option.eventId, "declined").catch(() => ({ ok: false as const, message: OFFLINE }));
            setSaving(false);
            setQuestion(null);
            toast(result.ok ? { title: "Declined", variant: "success" } : { title: "Your reply wasn't saved", description: result.message, variant: "danger" });
            await changed();
          })(),
      });
      return;
    }
    const at = option.kind === "move" ? option.slot : option;
    void fetchEvent(option.eventId, option.occurrenceStartUtc)
      .catch(() => null)
      .then((event) => {
        if (!event) {
          toast({ title: "That event isn't available any more", variant: "info" });
          return;
        }
        // Always asked here: the change was proposed, not made by hand.
        setQuestion({
          title: `${option.kind === "move" ? "Move" : "Shorten"} ${event.title}?`,
          description: `${dayText(dayKeyInZone(new Date(at.startUtc), zone), { weekday: "long", month: "long", day: "numeric" })}, ${timeRange(at, clock)}`,
          scopes: occurrenceOf(event) ? { singleAllowed: true } : undefined,
          notify: notifyFor(event),
          confirmLabel: option.kind === "move" ? "Move" : "Shorten",
          onConfirm: (choice) => void applyTimes({ event, startUtc: at.startUtc, endUtc: at.endUtc }, choice, false),
        });
      });
  }

  /* ─── Connections ───────────────────────────────────────────────────────── */

  async function connect(provider: "google" | "outlook" | "dev", accountId?: string) {
    setBusy(accountId ?? provider);
    try {
      if (provider === "dev") {
        const result = await connectDevCalendarAction();
        toast(result.ok ? { title: "Sample calendar added", variant: "success" } : { title: "Couldn't add it", description: result.message, variant: "danger" });
        await changed();
        return;
      }
      const response = await fetch(`/api/calendar/oauth/${provider}/start`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(accountId ? { accountId } : {}),
      });
      const data = (await response.json()) as { ok: true; url: string } | { ok: false; message: string };
      if (data.ok) window.location.assign(data.url);
      else toast({ title: "Couldn't start connecting", description: data.message, variant: "danger" });
    } catch {
      toast({ title: "Couldn't start connecting", description: OFFLINE, variant: "danger" });
    } finally {
      setBusy(null);
    }
  }

  async function syncNow(accountId: string) {
    setBusy(accountId);
    const result = await syncCalendarNowAction(accountId).catch(() => ({ ok: false as const, message: OFFLINE }));
    setBusy(null);
    toast(result.ok ? { title: "Calendar is up to date", variant: "success" } : { title: "The calendar couldn't be updated", description: result.message, variant: "danger" });
    await changed();
  }

  function toggle(calendar: CalendarListEntry) {
    if (calendar.id === null) {
      window.localStorage.setItem(HIDDEN_KEY, hideInternal ? "0" : "1");
      setHideInternal(!hideInternal);
      return;
    }
    const isHidden = !hidden.has(calendar.id);
    setVisibility((map) => new Map(map).set(calendar.id!, isHidden));
    void updateCalendarAction(calendar.id, { isHidden }).catch(() => undefined);
  }

  const sidebar = (
    <Sidebar
      anchor={anchor}
      shownDays={days}
      zone={zone}
      weekStartsOn={weekStartsOn}
      now={now}
      daysWithEvents={daysWithEvents}
      calendars={feed.calendars}
      accounts={feed.accounts}
      issues={feed.issues}
      settings={settings}
      hidden={hidden}
      busy={busy}
      onPickDay={(day) => {
        setAnchor(day);
        setSideOpen(false);
      }}
      onToggle={toggle}
      onColor={(calendar, colorToken) => void updateCalendarAction(calendar.id!, { colorToken }).then(load)}
      onConnect={(provider, accountId) => void connect(provider, accountId)}
      onSync={(accountId) => void syncNow(accountId)}
      onDisconnect={setDisconnecting}
      onIssue={(eventId) => {
        setSideOpen(false);
        void fetchEvent(eventId).catch(() => null).then((event) => (event ? setSelected(event) : toast({ title: "That event was deleted here", description: "The connected calendar still has to be told.", variant: "info" })));
      }}
    />
  );
  const planner = (
    <Planner
      clock={clock}
      version={version}
      onPlan={plan}
      onOpen={setSelected}
      onApply={applyOption}
      onBooked={() => void load()}
      onClose={() => setPlanning(false)}
    />
  );
  const zoneLabel = `${zoneName(zone)} (${offsetLabel(zone, now)})`;
  const attention = feed.issues.length > 0 || feed.accounts.some((account) => account.status === "needs-reconnect" || account.status === "error");

  return (
    <div className="flex h-[calc(100svh-var(--chrome-h)-3.5rem-env(safe-area-inset-bottom))] min-h-0 overflow-hidden md:h-[calc(100svh-var(--chrome-h))]">
      {/* Its room is kept from the first paint; the browser's width is known only later. */}
      <aside aria-label="Calendars" className="hidden w-60 shrink-0 overflow-y-auto border-r lg:block">{wide ? sidebar : null}</aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b px-2 sm:px-3">
          {wide ? null : (
            <Button variant="ghost" size="icon-sm" className="relative" aria-label={attention ? "Calendars, attention needed" : "Calendars"} onClick={() => setSideOpen(true)}>
              <PanelLeft aria-hidden="true" />
              {attention ? <span aria-hidden="true" className="absolute right-1 top-1 size-1.5 rounded-full bg-warning-500" /> : null}
            </Button>
          )}
          <h1 className="min-w-0 truncate px-1 text-title-3 font-semibold tracking-tight" aria-live="polite">
            {title}
          </h1>
          <div className="ml-1 flex shrink-0 items-center">
            <Button variant="ghost" size="icon-sm" aria-label={`Previous ${view === "agenda" ? "30 days" : view}`} onClick={() => step(-1)}>
              <ChevronLeft aria-hidden="true" />
            </Button>
            <Button variant="ghost" size="icon-sm" aria-label={`Next ${view === "agenda" ? "30 days" : view}`} onClick={() => step(1)}>
              <ChevronRight aria-hidden="true" />
            </Button>
          </div>
          <Button variant="outline" size="sm" className="max-md:hidden" onClick={() => setAnchor(today)} disabled={days.includes(today) && view !== "month" && view !== "agenda" ? true : anchor === today}>
            Today
          </Button>
          {phone && anchor !== today ? (
            <Button variant="ghost" size="icon-sm" aria-label="Go to today" onClick={() => setAnchor(today)}>
              <CalendarDays aria-hidden="true" />
            </Button>
          ) : null}

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {roomForZone ? (
              <Tooltip content="Times on this calendar use this zone. Change it in scheduling settings.">
                <button
                  type="button"
                  onClick={() => router.push(`${routes.settings.scheduling}?tab=preferences`)}
                  className="flex items-center gap-1.5 rounded-md px-2 py-1 text-caption text-muted-foreground hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                >
                  <Globe className="size-3.5" aria-hidden="true" /> {zoneLabel}
                </button>
              </Tooltip>
            ) : null}
            <Button variant="ghost" size="icon-sm" className="max-md:hidden" aria-label="Search events" onClick={() => setSearching(true)}>
              <Search aria-hidden="true" />
            </Button>
            <Button variant="ghost" size={wide ? "sm" : "icon-sm"} aria-pressed={planning} aria-label="Plan a meeting" onClick={() => setPlanning(!planning)} className={cn("max-md:hidden", planning && "bg-surface-strong")}>
              <Wand2 aria-hidden="true" /> {wide ? "Plan" : null}
            </Button>
            <SegmentedControl aria-label="View" size="sm" className="mx-1 max-md:hidden" options={VIEWS} value={view} onValueChange={setPickedView} />
            <div className="w-24 md:hidden">
              <PlainSelect aria-label="Calendar view" value={view} options={VIEWS} onChange={(next) => setPickedView(next as CalendarViewMode)} />
            </div>
            <Button size={wide ? "sm" : "icon-sm"} className="max-md:hidden" aria-label="Create event" onClick={() => createOn(days.includes(today) && view !== "day" ? today : anchor)}>
              <Plus aria-hidden="true" /> {wide ? "Create" : null}
            </Button>
          </div>
        </header>

        {stale ? (
          <div role="status" className="flex items-center justify-between gap-3 border-b bg-warning-50 px-4 py-1.5 text-caption text-warning-700">
            {stale}
            <button type="button" onClick={() => void load()} className="font-medium underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
              Try again
            </button>
          </div>
        ) : null}
        {/* A month that isn't loaded yet must not look like an empty one. */}
        <div aria-hidden="true" className={covered ? "h-0" : "h-0.5 shrink-0 animate-pulse bg-brand-600"} />

        <div className="relative flex min-h-0 flex-1 flex-col" aria-busy={!covered}>
          {view === "month" ? (
            <>
              <MonthView anchor={anchor} weekStartsOn={weekStartsOn} events={events} clock={clock} now={now} compact={phone} onOpen={setSelected} onCreateOn={createOn} onOpenDay={openDay} />
              {phone ? (
                <div className="flex min-h-0 flex-1 flex-col border-t border-border-strong">
                  <AgendaView days={[anchor]} events={events} clock={clock} now={now} onOpen={setSelected} onCreateOn={createOn} dense />
                </div>
              ) : null}
            </>
          ) : view === "agenda" ? (
            <AgendaView days={days} events={events} clock={clock} now={now} onOpen={setSelected} onCreateOn={createOn} />
          ) : (
            <>
            {phone && view === "day" ? <WeekStrip anchor={anchor} today={today} weekStartsOn={weekStartsOn} daysWithEvents={daysWithEvents} onPick={setAnchor} /> : null}
            <TimeGrid
              key={view}
              days={days}
              events={events}
              clock={clock}
              now={now}
              hours={settings.hours}
              hoursTimeZone={settings.hoursTimeZone}
              timeOff={feed.timeOff}
              busyKeys={busyKeys}
              selectedKey={selected ? eventKey(selected) : null}
              onOpen={setSelected}
              onCreate={startCreate}
              onChange={requestTimes}
              onOpenDay={openDay}
              showDates={!(phone && view === "day")}
            />
            </>
          )}
          {phone ? (
            <Button size="icon" aria-label="Create event" onClick={() => createOn(anchor)} className="absolute bottom-4 right-4 z-30 size-12 rounded-full shadow-lg">
              <Plus aria-hidden="true" />
            </Button>
          ) : null}
        </div>
      </div>

      {planning && roomForPlanner ? <aside aria-label="Plan" className="w-80 shrink-0 border-l">{planner}</aside> : null}

      <Drawer open={!wide && sideOpen} onOpenChange={setSideOpen} side="left" className="max-w-72">
        <DrawerTitle className="sr-only">Calendars</DrawerTitle>
        <DrawerDescription className="sr-only">Choose a day, show or hide calendars and manage connections.</DrawerDescription>
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto pt-1 [&>*]:shrink-0">
          <div className="space-y-0.5 border-b p-2 md:hidden">
            <Button variant="ghost" className="w-full justify-start" onClick={() => { setSideOpen(false); setSearching(true); }}>
              <Search aria-hidden="true" /> Search events
            </Button>
            <Button variant="ghost" className="w-full justify-start" onClick={() => { setSideOpen(false); setPlanning(true); }}>
              <Wand2 aria-hidden="true" /> Plan a meeting
            </Button>
          </div>
          {sidebar}
          <p className="flex items-center gap-1.5 border-t px-4 py-3 text-caption text-subtle-foreground">
            <Globe className="size-3.5" aria-hidden="true" /> {zoneLabel}
          </p>
        </div>
      </Drawer>
      <Drawer open={planning && !roomForPlanner} onOpenChange={setPlanning} className="sm:max-w-sm">
        <DrawerTitle className="sr-only">Plan</DrawerTitle>
        <DrawerDescription className="sr-only">Describe a meeting and choose an open time.</DrawerDescription>
        {planner}
      </Drawer>

      {selected && !editor ? (
        <EventDetails
          key={eventKey(selected)}
          event={selected}
          clock={clock}
          nativeVideo={settings.nativeVideo}
          busy={busy}
          onClose={() => setSelected(null)}
          onEdit={() => {
            setEditorError(null);
            setEditor({ event: selected, form: formOf(selected) });
          }}
          onEnd={(mode) => askEnd(selected, mode)}
          onDuplicate={() =>
            void duplicateEventAction(selected.id, occurrenceOf(selected))
              .catch(() => ({ ok: false as const, message: OFFLINE }))
              .then(async (result) => {
                if (!result.ok) {
                  toast({ title: "The event wasn't duplicated", description: result.message, variant: "danger" });
                  return;
                }
                toast({ title: "Copied to next week as a draft", description: "Confirm it when the time is right.", variant: "success" });
                const copy = await fetchEvent(result.eventId).catch(() => null);
                if (copy) {
                  setAnchor(dayKeyInZone(new Date(copy.startUtc), zone));
                  setSelected(copy);
                }
                await changed();
              })
          }
          onReply={(response) => void onSelected(response, () => setRsvpAction(selected.id, response), "Reply saved")}
          onInvite={() => {
            const count = guestsOf(selected).filter((person) => person.inviteStatus === "none" || person.inviteStatus === "failed").length;
            const provider = calendarOf(selected)?.accountProvider;
            const possible = provider === "google" || provider === "outlook" || settings.canMail;
            if (!possible) {
              toast({ title: "Invitations need a mailbox", description: "Connect one in Inbox, then send them from here.", variant: "info" });
              return;
            }
            setQuestion({
              title: "Send invitations?",
              description: `${
                provider !== "google" && provider !== "outlook" && settings.sampleMail
                  ? "Your mailbox is a sample, so guests won't receive anything."
                  : `${count} guest${count === 1 ? "" : "s"} will get the details and a way to reply.`
              }${selected.status === "tentative" ? " This also confirms the event." : ""}`,
              confirmLabel: "Send",
              onConfirm: () => {
                setQuestion(null);
                void onSelected("invite", async () => {
                  const result = await updateEventAction(selected.id, null, "all", selected.status === "tentative" ? { status: "confirmed" } : {}, { sendInvitations: true });
                  if (!result.ok) return result;
                  toast(
                    result.invitationsSent > 0
                      ? { title: `${result.invitationsSent} invitation${result.invitationsSent === 1 ? "" : "s"} sent`, variant: "success" }
                      : { title: "No invitation was sent", description: result.warnings.join(" ") || undefined, variant: "info" },
                  );
                  return { ok: true };
                });
              },
            });
          }}
          onConfirm={() => void onSelected("confirm", () => updateEventAction(selected.id, null, "all", { status: "confirmed" }), "Event confirmed")}
          onResolveSync={(choice) => void onSelected("sync", () => resolveSyncIssueAction(selected.id, choice))}
        />
      ) : null}

      {editor ? (
        <EventEditor
          key={editor.event ? eventKey(editor.event) : `new-${editor.form.date}-${editor.form.startTime}`}
          state={editor}
          settings={settings}
          calendars={feed.calendars}
          hour12={clock.hour12}
          saving={saving}
          error={editorError}
          onClose={() => setEditor(null)}
          onSave={save}
        />
      ) : null}
      {question ? <ChangeDialog question={question} loading={saving} onClose={() => setQuestion(null)} /> : null}
      <ConfirmDialog
        open={disconnecting !== null}
        onOpenChange={(open) => !open && setDisconnecting(null)}
        title={`Disconnect ${disconnecting?.isDevelopment ? "the sample calendar" : (disconnecting?.emailAddress ?? "")}?`}
        description={`Its events leave MeetingOS and stop counting as busy, so booking pages may offer those times. ${disconnecting && !disconnecting.isDevelopment ? `Nothing is deleted in ${PROVIDER_LABEL[disconnecting.provider]}.` : ""}`}
        confirmLabel="Disconnect"
        tone="danger"
        loading={busy === disconnecting?.id && disconnecting !== null}
        onConfirm={() => {
          const account = disconnecting!;
          setBusy(account.id);
          void disconnectCalendarAction(account.id)
            .catch(() => ({ ok: false as const, message: OFFLINE }))
            .then(async (result) => {
              setBusy(null);
              setDisconnecting(null);
              toast(result.ok ? { title: "Calendar disconnected", variant: "success" } : { title: "It wasn't disconnected", description: result.message, variant: "danger" });
              await changed();
            });
        }}
      />
      {searching ? (
        <SearchDialog
          clock={clock}
          onClose={() => setSearching(false)}
          onPick={(event) => {
            setSearching(false);
            setAnchor(dayKeyInZone(new Date(event.startUtc), zone));
            setSelected(event);
          }}
        />
      ) : null}
    </div>
  );
}

/** The week around the chosen day, one tap away on a phone. */
function WeekStrip({
  anchor,
  today,
  weekStartsOn,
  daysWithEvents,
  onPick,
}: {
  anchor: string;
  today: string;
  weekStartsOn: 0 | 1;
  daysWithEvents: Set<string>;
  onPick: (dayKey: string) => void;
}) {
  return (
    <div role="group" aria-label="Week" className="grid shrink-0 grid-cols-7 border-b px-1 py-1.5">
      {dayRange(weekStart(anchor, weekStartsOn), 7).map((day) => (
        <button
          key={day}
          type="button"
          onClick={() => onPick(day)}
          aria-pressed={day === anchor}
          aria-current={day === today ? "date" : undefined}
          aria-label={dayText(day, { weekday: "long", month: "long", day: "numeric" })}
          className="relative flex flex-col items-center gap-0.5 rounded-lg pb-1.5 pt-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          <span className="text-2xs text-subtle-foreground">{dayText(day, { weekday: "narrow" })}</span>
          <span
            className={cn(
              "flex size-8 items-center justify-center rounded-full text-body tabular-nums",
              day === anchor ? "bg-ink font-semibold text-ink-foreground" : day === today ? "font-semibold text-brand-700" : "",
            )}
          >
            {Number(day.slice(8))}
          </span>
          {daysWithEvents.has(day) ? <span aria-hidden="true" className="absolute bottom-0 size-1 rounded-full bg-brand-600" /> : null}
        </button>
      ))}
    </div>
  );
}

function SearchDialog({ clock, onClose, onPick }: { clock: Clock; onClose: () => void; onPick: (event: CalendarEventView) => void }) {
  const [text, setText] = React.useState("");
  const [state, setState] = React.useState<{ query: string; events: CalendarEventView[]; failed?: boolean }>({ query: "", events: [] });
  const [active, setActive] = React.useState(0);
  const query = text.trim();

  React.useEffect(() => {
    if (query.length < 2) return;
    const request = new AbortController();
    const show = (events: CalendarEventView[], failed = false) => {
      if (request.signal.aborted) return;
      setState({ query, events, failed });
      setActive(0);
    };
    const timer = window.setTimeout(() => {
      fetchMatchingEvents(query, request.signal).then(show, () => show([], true));
    }, 220);
    return () => {
      request.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  const ready = state.query === query && query.length >= 2;
  const results = query.length >= 2 ? state.events : [];
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent showClose={false} className="top-[12vh] max-w-xl translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Search events</DialogTitle>
        <DialogDescription className="sr-only">Find events by title, place, notes or guest.</DialogDescription>
        <div className="flex items-center gap-3 border-b px-4">
          <Search className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
          <input
            autoFocus
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") setActive((index) => Math.min(results.length - 1, index + 1));
              else if (event.key === "ArrowUp") setActive((index) => Math.max(0, index - 1));
              else if (event.key === "Enter" && results[active]) onPick(results[active]);
              else return;
              event.preventDefault();
            }}
            role="combobox"
            aria-expanded={results.length > 0}
            aria-controls="calendar-search-results"
            aria-activedescendant={results.length ? `calendar-result-${active}` : undefined}
            aria-label="Search events"
            placeholder="Title, place, notes or guest"
            className="h-12 w-full bg-transparent text-subtitle outline-none placeholder:text-subtle-foreground"
          />
        </div>
        <ul id="calendar-search-results" role="listbox" aria-label="Events" className="max-h-[50vh] overflow-y-auto p-1.5 empty:hidden">
          {results.map((event, index) => (
            <li key={eventKey(event)} id={`calendar-result-${index}`} role="option" aria-selected={index === active}>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => onPick(event)}
                onPointerMove={() => setActive(index)}
                className={`flex w-full items-baseline gap-3 rounded-md px-2.5 py-2 text-left ${index === active ? "bg-surface-strong" : ""}`}
              >
                <span className="min-w-0 flex-1 truncate text-body font-medium">{event.title}</span>
                <span className="shrink-0 text-caption tabular-nums text-muted-foreground">
                  {dayText(dayKeyInZone(new Date(event.startUtc), event.isAllDay ? event.timeZone : clock.zone), { month: "short", day: "numeric", year: "numeric" })}
                  {event.isAllDay ? "" : `, ${timeRange(event, clock)}`}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <p role="status" className="px-4 py-3 text-caption text-muted-foreground empty:hidden">
          {query.length < 2 ? "Type at least two letters." : !ready ? "Searching" : state.failed ? OFFLINE : results.length === 0 ? `No events match “${query}”.` : ""}
        </p>
      </DialogContent>
    </Dialog>
  );
}
