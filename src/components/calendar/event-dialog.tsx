"use client";

/**
 * Create/edit event dialog — validated inputs (title, times, zone, duration,
 * participants, agenda, reminders, recurrence with scope for series edits),
 * conflict warnings from the server, and live suggested times with reasons.
 */

import * as React from "react";
import { AlertTriangle, CalendarPlus, Loader2, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { MEETING_KINDS, MEETING_KIND_LABELS, VIDEO_PROVIDERS, VIDEO_PROVIDER_LABELS } from "@/lib/calendar/model";
import { browserTimeZone, formatInZone, listTimeZones } from "@/lib/calendar/tz";
import { cn } from "@/lib/utils";

export interface EventFormValue {
  id?: string;
  occurrenceStartUtc?: string;
  title: string;
  description: string;
  location: string;
  meetingKind: string;
  videoProvider: string;
  date: string; // YYYY-MM-DD in the dialog's zone
  startTime: string; // HH:MM
  durationMinutes: number;
  timeZone: string;
  isAllDay: boolean;
  showAs: "busy" | "free";
  visibility: "default" | "private";
  recurrence: null | { freq: "daily" | "weekly" | "monthly"; interval: number; byDay?: string[]; count?: number; until?: string };
  participants: { emailAddress: string; name?: string; role: "required" | "optional" }[];
  agenda: string[];
  reminders: { kind: "minutes-before" | "at-start"; minutesBefore?: number }[];
  conversationId: string | null;
  sendInvitations: boolean;
}

export const EMPTY_EVENT: EventFormValue = {
  title: "",
  description: "",
  location: "",
  meetingKind: "other",
  videoProvider: "none",
  date: "",
  startTime: "09:00",
  durationMinutes: 30,
  timeZone: "UTC",
  isAllDay: false,
  showAs: "busy",
  visibility: "default",
  recurrence: null,
  participants: [],
  agenda: [],
  reminders: [{ kind: "minutes-before", minutesBefore: 60 }],
  conversationId: null,
  sendInvitations: true,
};

const WEEKDAY_OPTIONS = [
  { value: "MO", label: "Mon" },
  { value: "TU", label: "Tue" },
  { value: "WE", label: "Wed" },
  { value: "TH", label: "Thu" },
  { value: "FR", label: "Fri" },
  { value: "SA", label: "Sat" },
  { value: "SU", label: "Sun" },
];

const DURATIONS = [15, 30, 45, 60, 90, 120, 180];

export function EventDialog({
  open,
  onOpenChange,
  initial,
  seriesScope, // "single" | "all" for editing; null for creating
  onSeriesScopeChange,
  submitting,
  warnings,
  onSubmit,
  suggestTimes,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial: EventFormValue;
  seriesScope: "single" | "series" | "all" | null;
  onSeriesScopeChange: (scope: "single" | "series" | "all") => void;
  submitting: boolean;
  warnings: string[];
  onSubmit: (value: EventFormValue, scope: "single" | "series" | "all") => void;
  suggestTimes: (input: { durationMinutes: number; date?: string }) => Promise<
    { startUtc: string; reasons: string[] }[] | null
  >;
}) {
  const { toast } = useToast();
  const [value, setValue] = React.useState<EventFormValue>(initial);
  const [participantInput, setParticipantInput] = React.useState("");
  const [agendaInput, setAgendaInput] = React.useState("");
  const [suggestions, setSuggestions] = React.useState<{ startUtc: string; reasons: string[] }[] | null>(null);
  const [suggesting, setSuggesting] = React.useState(false);
  const [touched, setTouched] = React.useState(false);

  React.useEffect(() => {
    if (open) {
      const next = { ...initial, timeZone: initial.timeZone || browserTimeZone() };
      requestAnimationFrame(() => {
        setValue(next);
        setTouched(false);
        setSuggestions(null);
        setParticipantInput("");
        setAgendaInput("");
      });
    }
  }, [open, initial]);

  const isEdit = Boolean(initial.id);
  const isSeriesEdit = isEdit && Boolean(initial.occurrenceStartUtc);

  function update(patch: Partial<EventFormValue>) {
    setTouched(true);
    setValue((current) => ({ ...current, ...patch }));
  }

  function addParticipant() {
    const email = participantInput.trim().toLowerCase();
    if (!email.includes("@")) {
      toast({ title: "Enter a valid email address", variant: "info" });
      return;
    }
    if (value.participants.some((participant) => participant.emailAddress === email)) return;
    update({
      participants: [...value.participants, { emailAddress: email, role: "required" }],
    });
    setParticipantInput("");
  }

  function addAgendaItem() {
    const item = agendaInput.trim();
    if (!item) return;
    update({ agenda: [...value.agenda, item.slice(0, 300)] });
    setAgendaInput("");
  }

  async function loadSuggestions() {
    setSuggesting(true);
    try {
      const result = await suggestTimes({ durationMinutes: value.durationMinutes, date: value.date });
      setSuggestions(result);
    } finally {
      setSuggesting(false);
    }
  }

  function applySuggestion(startUtc: string) {
    const zone = value.timeZone;
    const start = new Date(startUtc);
    update({
      date: formatInZone(start, zone, { year: "numeric", month: "2-digit", day: "2-digit" }).replace(/\//g, "-"),
      startTime: formatInZone(start, zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
    });
  }

  const titleError = touched && !value.title.trim() ? "Add a title" : null;
  const valid =
    value.title.trim().length > 0 &&
    /^\d{4}-\d{2}-\d{2}$/.test(value.date) &&
    /^\d{2}:\d{2}$/.test(value.startTime);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit event" : "New event"}</DialogTitle>
        </DialogHeader>

        {isSeriesEdit ? (
          <div className="rounded-lg border bg-surface p-3">
            <p className="text-xs font-semibold text-foreground">This event repeats. Apply changes to:</p>
            <div className="mt-2">
              <SegmentedControl
                options={[
                  { value: "single", label: "This event" },
                  { value: "series", label: "This & future" },
                  { value: "all", label: "All events" },
                ]}
                value={seriesScope ?? "single"}
                onValueChange={(next) => onSeriesScopeChange(next as "single" | "series" | "all")}
              />
            </div>
          </div>
        ) : null}

        <div className="grid gap-4">
          <Field label="Title" htmlFor="event-title" required error={titleError}>
            <Input
              id="event-title"
              value={value.title}
              onChange={(event) => update({ title: event.target.value })}
              placeholder="Strategy review"
              maxLength={200}
              autoFocus
            />
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Date" htmlFor="event-date" required>
              <Input
                id="event-date"
                type="date"
                value={value.date}
                onChange={(event) => update({ date: event.target.value })}
              />
            </Field>
            <Field label="Start time" htmlFor="event-time" required>
              <Input
                id="event-time"
                type="time"
                value={value.startTime}
                disabled={value.isAllDay}
                onChange={(event) => update({ startTime: event.target.value })}
              />
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Duration" htmlFor="event-duration">
              <Select value={String(value.durationMinutes)} onValueChange={(next) => update({ durationMinutes: Number(next) })}>
                <SelectTrigger id="event-duration">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DURATIONS.map((minutes) => (
                    <SelectItem key={minutes} value={String(minutes)}>
                      {minutes >= 60
                        ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ""}`
                        : `${minutes} min`}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Meeting type" htmlFor="event-kind">
              <Select value={value.meetingKind} onValueChange={(next) => update({ meetingKind: next })}>
                <SelectTrigger id="event-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MEETING_KINDS.map((kind) => (
                    <SelectItem key={kind} value={kind}>
                      {MEETING_KIND_LABELS[kind]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
            <Field label="Time zone" htmlFor="event-zone">
              <Select value={value.timeZone} onValueChange={(next) => update({ timeZone: next })}>
                <SelectTrigger id="event-zone" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="max-h-64">
                  {(["UTC", browserTimeZone(), ...listTimeZones().filter((zone) => zone !== "UTC")]
                    .filter((zone, index, all) => all.indexOf(zone) === index)
                    .map((zone) => (
                      <SelectItem key={zone} value={zone}>
                        {zone.replace(/_/g, " ")}
                      </SelectItem>
                    ))
                  )}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Location" htmlFor="event-location">
              <Input
                id="event-location"
                value={value.location}
                onChange={(event) => update({ location: event.target.value })}
                placeholder="Room 4 / video link"
                maxLength={300}
              />
            </Field>
            <Field label="Video" htmlFor="event-video">
              <Select value={value.videoProvider} onValueChange={(next) => update({ videoProvider: next })}>
                <SelectTrigger id="event-video">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {VIDEO_PROVIDERS.map((provider) => (
                    <SelectItem key={provider} value={provider}>
                      {VIDEO_PROVIDER_LABELS[provider]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          </div>

          <Field label="Participants" htmlFor="event-participants" description="Press Enter to add. Invitations are sent when you save with invite enabled.">
            <div className="flex gap-2">
              <Input
                id="event-participants"
                type="email"
                value={participantInput}
                onChange={(event) => setParticipantInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addParticipant();
                  }
                }}
                placeholder="name@company.com"
              />
              <Button type="button" variant="outline" size="sm" onClick={addParticipant}>
                Add
              </Button>
            </div>
            {value.participants.length > 0 ? (
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {value.participants.map((participant, index) => (
                  <li
                    key={participant.emailAddress}
                    className="inline-flex items-center gap-1 rounded-full border bg-surface px-2.5 py-1 text-xs text-foreground"
                  >
                    <button
                      type="button"
                      className="text-subtle-foreground transition-colors hover:text-foreground"
                      onClick={() =>
                        update({
                          participants: value.participants.filter((_, i) => i !== index),
                        })
                      }
                      aria-label={`Remove ${participant.emailAddress}`}
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                    {participant.emailAddress}
                    <button
                      type="button"
                      className="font-medium text-subtle-foreground underline-offset-2 hover:underline"
                      onClick={() =>
                        update({
                          participants: value.participants.map((item, i) =>
                            i === index
                              ? { ...item, role: item.role === "required" ? "optional" : "required" }
                              : item,
                          ),
                        })
                      }
                    >
                      {participant.role}
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </Field>

          <Field label="Agenda" htmlFor="event-agenda" description="Optional items saved to the Meeting Workspace.">
            <div className="flex gap-2">
              <Input
                id="event-agenda"
                value={agendaInput}
                onChange={(event) => setAgendaInput(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    addAgendaItem();
                  }
                }}
                placeholder="Review Q3 numbers"
              />
              <Button type="button" variant="outline" size="sm" onClick={addAgendaItem}>
                Add
              </Button>
            </div>
            {value.agenda.length > 0 ? (
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
                {value.agenda.map((item, index) => (
                  <li key={`${item}-${index}`} className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate">{item}</span>
                    <button
                      type="button"
                      className="text-subtle-foreground hover:text-foreground"
                      onClick={() => update({ agenda: value.agenda.filter((_, i) => i !== index) })}
                      aria-label="Remove agenda item"
                    >
                      <X className="size-3.5" aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ol>
            ) : null}
          </Field>

          <Field label="Description" htmlFor="event-description">
            <textarea
              id="event-description"
              value={value.description}
              onChange={(event) => update({ description: event.target.value })}
              rows={3}
              maxLength={8000}
              className="field-input min-h-20 w-full rounded-lg border border-border-strong bg-background px-3 py-2 text-sm text-foreground shadow-xs placeholder:text-subtle-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
              placeholder="Context, links, preparation notes…"
            />
          </Field>

          <div className="rounded-xl border bg-surface/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-subtle-foreground">Repeat</p>
            <div className="mt-2">
              <SegmentedControl
                options={[
                  { value: "none", label: "Does not repeat" },
                  { value: "daily", label: "Daily" },
                  { value: "weekly", label: "Weekly" },
                  { value: "monthly", label: "Monthly" },
                ]}
                value={value.recurrence?.freq ?? "none"}
                onValueChange={(next) =>
                  update({
                    recurrence:
                      next === "none"
                        ? null
                        : { freq: next as "daily" | "weekly" | "monthly", interval: 1 },
                  })
                }
              />
            </div>
            {value.recurrence ? (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {value.recurrence.freq === "weekly" ? (
                  <div className="sm:col-span-2">
                    <p className="text-xs font-medium text-muted-foreground">On days</p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {WEEKDAY_OPTIONS.map((option) => {
                        const selected = value.recurrence?.byDay?.includes(option.value) ?? false;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            aria-pressed={selected}
                            onClick={() => {
                              const current = value.recurrence?.byDay ?? [];
                              const next = selected
                                ? current.filter((day) => day !== option.value)
                                : [...current, option.value];
                              update({ recurrence: { ...value.recurrence!, byDay: next.length ? next : undefined } });
                            }}
                            className={cn(
                              "rounded-md border px-2.5 py-1 text-xs font-medium transition-colors",
                              selected
                                ? "border-brand-500 bg-brand-50 text-brand-700"
                                : "border-border-strong text-muted-foreground hover:bg-surface",
                            )}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <Field label="Every" htmlFor="event-interval">
                  <div className="flex items-center gap-2">
                    <Input
                      id="event-interval"
                      type="number"
                      min={1}
                      max={52}
                      value={value.recurrence.interval}
                      onChange={(event) =>
                        update({
                          recurrence: { ...value.recurrence!, interval: Math.max(1, Number(event.target.value) || 1) },
                        })
                      }
                      className="w-20"
                    />
                    <span className="text-sm text-muted-foreground">
                      {value.recurrence.freq === "daily" ? "days" : value.recurrence.freq === "weekly" ? "weeks" : "months"}
                    </span>
                  </div>
                </Field>
                <Field label="Ends (optional)" htmlFor="event-until">
                  <Input
                    id="event-until"
                    type="date"
                    value={value.recurrence.until ?? ""}
                    onChange={(event) =>
                      update({
                        recurrence: { ...value.recurrence!, until: event.target.value || undefined },
                      })
                    }
                  />
                </Field>
              </div>
            ) : null}
          </div>

          <div className="rounded-xl border bg-surface/60 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-subtle-foreground">Reminders</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {(
                [
                  { label: "1 hour before", kind: "minutes-before" as const, minutesBefore: 60 },
                  { label: "20 min before", kind: "minutes-before" as const, minutesBefore: 20 },
                  { label: "5 min before", kind: "minutes-before" as const, minutesBefore: 5 },
                  { label: "At start", kind: "at-start" as const, minutesBefore: null },
                ] as const
              ).map((option) => {
                const selected = value.reminders.some((reminder) =>
                  option.kind === "at-start"
                    ? reminder.kind === "at-start"
                    : reminder.kind === "minutes-before" && reminder.minutesBefore === option.minutesBefore,
                );
                return (
                  <button
                    key={option.label}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      const next = selected
                        ? value.reminders.filter((reminder) =>
                            option.kind === "at-start"
                              ? reminder.kind !== "at-start"
                              : !(reminder.kind === "minutes-before" && reminder.minutesBefore === option.minutesBefore),
                          )
                        : [
                            ...value.reminders,
                            option.kind === "at-start"
                              ? { kind: "at-start" as const }
                              : { kind: "minutes-before" as const, minutesBefore: option.minutesBefore },
                          ];
                      update({ reminders: next });
                    }}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      selected
                        ? "border-brand-500 bg-brand-50 text-brand-700"
                        : "border-border-strong text-muted-foreground hover:bg-surface",
                    )}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border bg-surface/60 p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-subtle-foreground">
                <Sparkles className="size-3.5 text-brand-500" aria-hidden="true" />
                Suggested times
              </p>
              <Button type="button" variant="ghost" size="xs" disabled={suggesting} onClick={() => void loadSuggestions()}>
                {suggesting ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                Find times
              </Button>
            </div>
            {suggesting ? (
              <p className="mt-3 text-sm text-muted-foreground">Checking your real availability…</p>
            ) : suggestions ? (
              suggestions.length === 0 ? (
                <p className="mt-3 text-sm text-muted-foreground">
                  No open slots found — adjust the duration or clear some time.
                </p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {suggestions.map((suggestion) => (
                    <li key={suggestion.startUtc}>
                      <button
                        type="button"
                        onClick={() => applySuggestion(suggestion.startUtc)}
                        className="w-full rounded-lg border bg-background px-3 py-2 text-left transition-colors hover:border-brand-300 hover:bg-brand-50/40"
                      >
                        <span className="text-sm font-medium text-foreground">
                          {formatInZone(new Date(suggestion.startUtc), value.timeZone, {
                            weekday: "short",
                            month: "short",
                            day: "numeric",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </span>
                        <span className="mt-0.5 block text-xs text-subtle-foreground">{suggestion.reasons[0]}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )
            ) : (
              <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
                Real openings on your calendar, with the reason each one works.
              </p>
            )}
          </div>
        </div>

        {warnings.length > 0 ? (
          <div className="rounded-lg border border-warning-200 bg-warning-50 p-3">
            {warnings.map((warning) => (
              <p key={warning} className="flex items-start gap-2 text-sm text-warning-700">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                {warning}
              </p>
            ))}
          </div>
        ) : null}

        <div className="flex items-center justify-between gap-3 border-t pt-4">
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            <input
              type="checkbox"
              checked={value.sendInvitations}
              onChange={(event) => update({ sendInvitations: event.target.checked })}
              className="size-4 rounded border-border-strong accent-brand-600"
              disabled={value.participants.length === 0}
            />
            Send invitations
          </label>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={submitting}>
              Cancel
            </Button>
            <Button size="sm" disabled={submitting || !valid} onClick={() => onSubmit(value, seriesScope ?? "all")}>
              {submitting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <CalendarPlus aria-hidden="true" />}
              {isEdit ? "Save changes" : "Create event"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
