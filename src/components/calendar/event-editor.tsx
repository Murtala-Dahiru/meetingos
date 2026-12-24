"use client";

import * as React from "react";
import { ChevronDown, Link2, Plus, Sparkles, X } from "lucide-react";
import { draftAgendaAction, suggestTimesAction } from "@/app/(app)/calendar/actions";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea, inputControlClass } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch, SwitchRow } from "@/components/ui/switch";
import { MEETING_KINDS, MEETING_KIND_LABELS, type CalendarEventView, type CalendarListEntry, type RecurrenceView } from "@/lib/calendar/model";
import { dayKeyInZone, daysBetween, listTimeZones, offsetLabel, shiftDayKey } from "@/lib/calendar/tz";
import type { SuggestTimesResult } from "@/lib/server/calendar/suggest";
import type { CalendarSettings } from "@/lib/server/calendar/workspace";
import { cn } from "@/lib/utils";
import { changedFields, checkForm, dayCode, formTimes, reminderText, repeatText, timesOf, type EventForm, type VideoChoice } from "./event-form";
import { durationText, type Clock } from "./format";
import { PeopleInput } from "./people-input";
import { SlotList } from "./slot-list";

const REMINDERS = [0, 5, 10, 20, 30, 60, 120, 1440, 2880];
const WEEKDAYS = [
  ["MO", "M", "Monday"],
  ["TU", "T", "Tuesday"],
  ["WE", "W", "Wednesday"],
  ["TH", "T", "Thursday"],
  ["FR", "F", "Friday"],
  ["SA", "S", "Saturday"],
  ["SU", "S", "Sunday"],
] as const;

export interface EditorState {
  form: EventForm;
  /** Null for a new event. */
  event: CalendarEventView | null;
}

export function EventEditor({
  state,
  settings,
  calendars,
  hour12,
  saving,
  error,
  onClose,
  onSave,
}: {
  state: EditorState;
  settings: CalendarSettings;
  calendars: CalendarListEntry[];
  hour12: boolean;
  saving: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (form: EventForm, sendInvitations: boolean) => void;
}) {
  const [form, setForm] = React.useState(state.form);
  const [submitted, setSubmitted] = React.useState(false);
  const [discarding, setDiscarding] = React.useState(false);
  const [more, setMore] = React.useState(state.event !== null && (state.form.description !== "" || state.form.agenda.length > 0));
  const calendar = calendars.find((item) => item.id === form.calendarId) ?? calendars[0];
  const providerInvites = calendar?.accountProvider === "google" || calendar?.accountProvider === "outlook";
  const canInvite = providerInvites || settings.canMail;
  const [invite, setInvite] = React.useState(true);
  const [finding, setFinding] = React.useState(false);
  const [found, setFound] = React.useState<SuggestTimesResult | null>(null);
  const [findError, setFindError] = React.useState<string | null>(null);
  const [drafting, setDrafting] = React.useState(false);
  const [now] = React.useState(() => new Date());
  const id = React.useId();
  const titleRef = React.useRef<HTMLTextAreaElement>(null);

  const isNew = state.event === null;
  const errors = submitted ? checkForm(form) : {};
  const times = formTimes(form);
  const minutes = times ? Math.round((times.endUtc.getTime() - times.startUtc.getTime()) / 60_000) : 0;
  const dirty = isNew ? form.title !== state.form.title || form.guests.length !== state.form.guests.length || form.description !== state.form.description : Object.keys(changedFields(state.form, form)).length > 0;
  const set = (patch: Partial<EventForm>) => setForm((current) => ({ ...current, ...patch }));
  const zones = React.useMemo(
    () => listTimeZones().map((zone) => ({ value: zone, label: `${zone.replace(/_/g, " ")} (${offsetLabel(zone, now)})` })),
    [now],
  );
  const videoOptions: { value: VideoChoice; label: string }[] = [
    { value: "none", label: "No video" },
    ...(settings.nativeVideo || form.video === "meetingos" ? [{ value: "meetingos" as const, label: "MeetingOS room" }] : []),
    ...(settings.zoom || form.video === "zoom" ? [{ value: "zoom" as const, label: "Zoom" }] : []),
    ...(calendar?.accountProvider === "google" || form.video === "google-meet" ? [{ value: "google-meet" as const, label: "Google Meet" }] : []),
    ...(calendar?.accountProvider === "outlook" || form.video === "teams" ? [{ value: "teams" as const, label: "Microsoft Teams" }] : []),
    { value: "link", label: "Paste a link" },
  ];

  /** Moving the start keeps the length, as people expect. */
  function setStart(patch: { date?: string; startTime?: string }) {
    const next = { ...form, ...patch };
    const before = formTimes(form);
    const after = formTimes({ ...next, endDate: next.date, endTime: "23:59" });
    if (form.isAllDay && patch.date) {
      set({ ...patch, endDate: shiftDayKey(patch.date, Math.max(0, daysBetween(form.date, form.endDate))) });
      return;
    }
    if (!before || !after || before.endUtc <= before.startUtc) {
      set(patch);
      return;
    }
    const length = before.endUtc.getTime() - before.startUtc.getTime();
    const end = timesOf({ startUtc: after.startUtc, endUtc: new Date(after.startUtc.getTime() + length) }, form.timeZone, false);
    const recurrence =
      patch.date && form.recurrence?.freq === "weekly" && form.recurrence.byDay?.length === 1
        ? { ...form.recurrence, byDay: [dayCode(patch.date)] }
        : form.recurrence;
    set({ ...patch, endDate: end.endDate, endTime: end.endTime, recurrence });
  }

  function setRepeat(value: string) {
    const weekly = (byDay: string[], interval = 1): RecurrenceView => ({ freq: "weekly", interval, byDay });
    const rules: Record<string, RecurrenceView | null> = {
      none: null,
      daily: { freq: "daily", interval: 1 },
      weekdays: weekly(["MO", "TU", "WE", "TH", "FR"]),
      weekly: weekly([dayCode(form.date)]),
      biweekly: weekly([dayCode(form.date)], 2),
      monthly: { freq: "monthly", interval: 1 },
      yearly: { freq: "monthly", interval: 12 },
    };
    set({ recurrence: rules[value] ?? null });
  }
  const rule = form.recurrence;
  const repeatValue = !rule
    ? "none"
    : rule.freq === "daily"
      ? "daily"
      : rule.freq === "monthly"
        ? rule.interval % 12 === 0
          ? "yearly"
          : "monthly"
        : rule.byDay?.length === 5 && !rule.byDay.some((day) => day === "SA" || day === "SU") && rule.interval === 1
          ? "weekdays"
          : rule.interval === 2
            ? "biweekly"
            : "weekly";

  async function findTime() {
    setFinding(true);
    setFindError(null);
    const today = dayKeyInZone(new Date(), form.timeZone);
    const from = form.date > today ? form.date : today;
    try {
      const result = await suggestTimesAction({
        durationMinutes: Math.max(15, Math.min(720, minutes || settings.defaultDurationMinutes)),
        timeZone: form.timeZone,
        fromDay: from,
        toDay: shiftDayKey(from, 7),
        participants: form.guests.map(({ emailAddress, optional }) => ({ emailAddress, optional })),
        excludeEventIds: state.event && !state.event.recurrence ? [state.event.id] : undefined,
        limit: 5,
      });
      if (result.ok) setFound(result.result);
      else setFindError(result.message);
    } catch {
      setFindError("Couldn't look for times. Check your connection and try again.");
    } finally {
      setFinding(false);
    }
  }

  async function draftAgenda() {
    if (!state.event) return;
    setDrafting(true);
    const result = await draftAgendaAction(state.event.id).catch(() => null);
    setDrafting(false);
    if (result?.ok) set({ agenda: [...form.agenda.filter((item) => item.trim()), ...result.agenda] });
  }

  function submit() {
    setSubmitted(true);
    const problems = checkForm(form);
    if (Object.keys(problems).length > 0) {
      if (problems.title) titleRef.current?.focus();
      return;
    }
    onSave(form, isNew && invite && canInvite && form.guests.length > 0);
  }

  const clock: Clock = { zone: form.timeZone, hour12 };
  return (
    <>
      <Dialog open onOpenChange={(open) => (!open ? (dirty ? setDiscarding(true) : onClose()) : undefined)}>
        <DialogContent className="flex max-h-[calc(100dvh-2rem)] max-w-2xl flex-col gap-0 overflow-hidden p-0 max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:rounded-none max-sm:border-0">
          <form
            className="flex min-h-0 flex-1 flex-col"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            <div className="border-b px-5 pb-3 pt-4 sm:px-6">
              <DialogTitle className="text-caption font-medium text-subtle-foreground">{isNew ? "New event" : "Edit event"}</DialogTitle>
              <DialogDescription className="sr-only">Title, time, guests and details of the event.</DialogDescription>
              <label htmlFor={`${id}-title`} className="sr-only">
                Title
              </label>
              {/* Grows with a long title, but holds a single line of text. */}
              <textarea
                id={`${id}-title`}
                ref={titleRef}
                rows={1}
                autoFocus
                value={form.title}
                onChange={(event) => set({ title: event.target.value.replace(/\n/g, " ") })}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  submit();
                }}
                placeholder="Add a title"
                maxLength={200}
                aria-invalid={errors.title ? true : undefined}
                aria-describedby={errors.title ? `${id}-title-error` : undefined}
                className="mt-1 block max-h-24 w-full resize-none bg-transparent pr-8 text-title-2 [field-sizing:content] font-semibold tracking-tight text-foreground outline-none placeholder:text-subtle-foreground"
              />
              {errors.title ? (
                <p id={`${id}-title-error`} role="alert" className="mt-1 text-xs font-medium text-danger-700">
                  {errors.title}
                </p>
              ) : null}
            </div>

            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5 sm:px-6">
              <section aria-label="Time" className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Starts" htmlFor={`${id}-date`} error={errors.start}>
                    <When
                      name="Start"
                      date={form.date}
                      time={form.isAllDay ? null : form.startTime}
                      onDate={(date) => setStart({ date })}
                      onTime={(startTime) => setStart({ startTime })}
                    />
                  </Field>
                  <Field label="Ends" htmlFor={`${id}-end-date`} error={errors.end}>
                    <When
                      name="End"
                      date={form.endDate}
                      min={form.date}
                      time={form.isAllDay ? null : form.endTime}
                      onDate={(endDate) => set({ endDate })}
                      onTime={(endTime) => set({ endTime })}
                    />
                  </Field>
                </div>
                <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                  <span className="flex items-center gap-2">
                    <Switch
                      id={`${id}-allday`}
                      checked={form.isAllDay}
                      onCheckedChange={(isAllDay) =>
                        set({ isAllDay, showAs: isAllDay ? "free" : "busy", endDate: isAllDay ? form.endDate : form.date, ...(isAllDay ? {} : { startTime: "09:00", endTime: "10:00" }) })
                      }
                    />
                    <label htmlFor={`${id}-allday`} className="text-body">
                      All day
                    </label>
                  </span>
                  {!form.isAllDay && minutes > 0 ? <span className="text-body tabular-nums text-muted-foreground">{durationText(minutes)}</span> : null}
                  <div className="min-w-0 flex-1 sm:max-w-72">
                    <Combobox aria-label="Time zone" options={zones} value={form.timeZone} onValueChange={(timeZone) => set({ timeZone })} searchPlaceholder="Search time zones" />
                  </div>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Repeats" htmlFor={`${id}-repeat`} error={errors.recurrence}>
                    <RepeatSelect value={repeatValue} dayKey={form.date} disabled={state.event?.isProviderInstance ?? false} onChange={setRepeat} />
                  </Field>
                  {rule ? (
                    <Field label="Ends repeating" htmlFor={`${id}-until`}>
                      <RepeatEnd rule={rule} date={form.date} onChange={(recurrence) => set({ recurrence })} />
                    </Field>
                  ) : null}
                </div>
                {rule?.freq === "weekly" ? (
                  <div role="group" aria-label="Repeat on" className="flex gap-1.5">
                    {WEEKDAYS.map(([code, letter, name]) => {
                      const on = rule.byDay?.includes(code) ?? dayCode(form.date) === code;
                      return (
                        <button
                          key={code}
                          type="button"
                          aria-label={name}
                          aria-pressed={on}
                          onClick={() => {
                            const days = rule.byDay ?? [dayCode(form.date)];
                            set({ recurrence: { ...rule, byDay: on ? days.filter((day) => day !== code) : [...days, code] } });
                          }}
                          className={cn(
                            "size-8 rounded-full border text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                            on ? "border-ink bg-ink text-ink-foreground" : "text-muted-foreground hover:bg-surface-strong",
                          )}
                        >
                          {letter}
                        </button>
                      );
                    })}
                  </div>
                ) : null}
                {rule ? <p className="text-caption text-muted-foreground">{repeatText(rule, form.date)}</p> : null}
                {state.event?.isProviderInstance ? (
                  <p className="text-caption text-muted-foreground">This series is managed in the connected calendar. Changes here apply to this date only.</p>
                ) : null}
              </section>

              <section aria-label="Guests" className="space-y-3 border-t pt-5">
                <div className="flex items-center justify-between gap-3">
                  <label htmlFor={`${id}-guests`} className="text-sm font-medium">
                    Guests
                  </label>
                  {form.isAllDay ? null : (
                    <Button variant="outline" size="xs" loading={finding} onClick={() => void findTime()}>
                      Find a time
                    </Button>
                  )}
                </div>
                {findError ? (
                  <p role="alert" className="text-xs font-medium text-danger-700">
                    {findError}
                  </p>
                ) : null}
                {found ? (
                  <div className="rounded-lg border bg-surface px-3 pb-3 pt-1">
                    <div className="flex items-center justify-between pt-1">
                      <h3 className="text-caption font-medium text-muted-foreground">Open times</h3>
                      <Button variant="ghost" size="icon-xs" aria-label="Close open times" onClick={() => setFound(null)}>
                        <X aria-hidden="true" />
                      </Button>
                    </div>
                    <SlotList
                      result={found}
                      clock={clock}
                      onPick={(slot) => {
                        set(timesOf({ startUtc: new Date(slot.startUtc), endUtc: new Date(slot.endUtc) }, form.timeZone, false));
                        setFound(null);
                      }}
                    />
                  </div>
                ) : null}
                <PeopleInput id={`${id}-guests`} guests={form.guests} onChange={(guests) => set({ guests })} />
                {isNew && form.guests.length > 0 ? (
                  <SwitchRow
                    id={`${id}-invite`}
                    title="Send invitations"
                    checked={invite && canInvite}
                    disabled={!canInvite}
                    onCheckedChange={setInvite}
                    description={
                      providerInvites
                        ? `${calendar!.accountProvider === "google" ? "Google Calendar" : "Outlook"} sends them when the event is saved.`
                        : settings.canMail && settings.sampleMail
                          ? "Your mailbox is a sample, so guests won't receive anything."
                          : settings.canMail
                          ? "Each guest gets an email with a calendar file and a reply link."
                          : "Connect a mailbox in Inbox to send invitations. Until then guests aren't told."
                    }
                  />
                ) : null}
              </section>

              <section aria-label="Place" className="grid gap-3 border-t pt-5 sm:grid-cols-2">
                <Field label="Location" htmlFor={`${id}-location`}>
                  <Input value={form.location} maxLength={300} onChange={(event) => set({ location: event.target.value })} placeholder="Room, address or phone" />
                </Field>
                <Field label="Video" htmlFor={`${id}-video`}>
                  <PlainSelect value={form.video} options={videoOptions} onChange={(video) => set({ video: video as VideoChoice })} />
                </Field>
                {form.video === "link" ? (
                  <Field label="Video link" htmlFor={`${id}-video-url`} error={errors.videoUrl} className="sm:col-span-2">
                    <Input type="url" inputMode="url" value={form.videoUrl} leadingIcon={<Link2 />} placeholder="https://" onChange={(event) => set({ videoUrl: event.target.value })} />
                  </Field>
                ) : null}
              </section>

              <section aria-label="Reminders and calendar" className="grid gap-3 border-t pt-5 sm:grid-cols-2">
                <Reminders id={id} value={form.reminders} onChange={(reminders) => set({ reminders })} />
                <Field label="Calendar" htmlFor={`${id}-calendar`} description={isNew ? undefined : "Duplicate the event to put it on another calendar."}>
                  <PlainSelect
                    value={form.calendarId ?? "internal"}
                    disabled={!isNew}
                    options={calendars
                      .filter((item) => item.isWritable || item.id === form.calendarId)
                      .map((item) => ({ value: item.id ?? "internal", label: item.id ? `${item.displayName} (${item.accountName})` : "MeetingOS" }))}
                    onChange={(value) => {
                      const calendarId = value === "internal" ? null : value;
                      set({ calendarId, video: form.video === "google-meet" || form.video === "teams" ? "none" : form.video });
                    }}
                  />
                </Field>
              </section>

              <section className="border-t pt-4">
                <button
                  type="button"
                  aria-expanded={more}
                  onClick={() => setMore(!more)}
                  className="flex w-full items-center justify-between rounded-md py-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                >
                  Notes, agenda and options
                  <ChevronDown className={cn("size-4 text-subtle-foreground transition-transform", more && "rotate-180")} aria-hidden="true" />
                </button>
                {more ? (
                  <div className="space-y-4 pt-4">
                    <Field label="Notes" htmlFor={`${id}-notes`}>
                      <Textarea value={form.description} maxLength={8000} onChange={(event) => set({ description: event.target.value })} placeholder="What guests should know" />
                    </Field>
                    <Agenda items={form.agenda} onChange={(agenda) => set({ agenda })} onDraft={isNew ? undefined : () => void draftAgenda()} drafting={drafting} />
                    <div className="grid gap-3 sm:grid-cols-3">
                      <Field label="Type" htmlFor={`${id}-kind`}>
                        <PlainSelect
                          value={form.meetingKind}
                          options={MEETING_KINDS.map((kind) => ({ value: kind, label: MEETING_KIND_LABELS[kind] }))}
                          onChange={(kind) => set({ meetingKind: kind as EventForm["meetingKind"] })}
                        />
                      </Field>
                      <Field label="Show as" htmlFor={`${id}-showas`}>
                        <PlainSelect
                          value={form.showAs}
                          options={[
                            { value: "busy", label: "Busy" },
                            { value: "free", label: "Free" },
                          ]}
                          onChange={(showAs) => set({ showAs: showAs as EventForm["showAs"] })}
                        />
                      </Field>
                      <Field label="Visibility" htmlFor={`${id}-visibility`}>
                        <PlainSelect
                          value={form.visibility}
                          options={[
                            { value: "default", label: "Standard" },
                            { value: "private", label: "Private" },
                          ]}
                          onChange={(visibility) => set({ visibility: visibility as EventForm["visibility"] })}
                        />
                      </Field>
                    </div>
                    <SwitchRow
                      id={`${id}-tentative`}
                      title="Tentative"
                      description="Keep it as a draft. Colleagues see it once you confirm it or send invitations."
                      checked={form.tentative}
                      onCheckedChange={(tentative) => set({ tentative })}
                    />
                  </div>
                ) : null}
              </section>
            </div>

            <div className="flex items-center gap-3 border-t px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
              <p role="alert" className="min-w-0 flex-1 text-caption font-medium text-danger-700">
                {error ?? (Object.keys(errors).length ? "Check the marked fields." : "")}
              </p>
              <Button variant="outline" onClick={() => (dirty ? setDiscarding(true) : onClose())}>
                Cancel
              </Button>
              <Button type="submit" loading={saving} disabled={!isNew && !dirty}>
                {isNew ? (form.guests.length > 0 && invite && canInvite ? "Create and invite" : "Create event") : "Save changes"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
      <ConfirmDialog
        open={discarding}
        onOpenChange={setDiscarding}
        title={isNew ? "Discard this event?" : "Discard your changes?"}
        description="What you entered won't be saved."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        tone="danger"
        onConfirm={onClose}
      />
    </>
  );
}

type Wired = { id?: string; "aria-label"?: string; "aria-describedby"?: string; "aria-invalid"?: boolean };

export function PlainSelect({
  value,
  options,
  onChange,
  disabled,
  ...wired
}: { value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean } & Wired) {
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled}>
      <SelectTrigger {...wired}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function When({
  name,
  date,
  min,
  time,
  onDate,
  onTime,
  ...wired
}: { name: string; date: string; min?: string; time: string | null; onDate: (value: string) => void; onTime: (value: string) => void } & Wired) {
  return (
    <div className="flex gap-2">
      <Input {...wired} type="date" value={date} min={min} onChange={(event) => onDate(event.target.value)} className="min-w-0 flex-1" />
      {time === null ? null : (
        <Input type="time" aria-label={`${name} time`} aria-invalid={wired["aria-invalid"]} value={time} onChange={(event) => onTime(event.target.value)} className="w-28 shrink-0" />
      )}
    </div>
  );
}

function RepeatSelect({ value, dayKey, disabled, onChange, ...wired }: { value: string; dayKey: string; disabled: boolean; onChange: (value: string) => void } & Wired) {
  const day = dayKey ? repeatText({ freq: "weekly", interval: 1 }, dayKey) : "Every week";
  return (
    <PlainSelect
      {...wired}
      value={value}
      disabled={disabled}
      onChange={onChange}
      options={[
        { value: "none", label: "Doesn't repeat" },
        { value: "daily", label: "Every day" },
        { value: "weekdays", label: "Every weekday" },
        { value: "weekly", label: value === "weekly" ? "Every week" : day },
        { value: "biweekly", label: "Every 2 weeks" },
        { value: "monthly", label: "Every month" },
        { value: "yearly", label: "Every year" },
      ]}
    />
  );
}

function RepeatEnd({ rule, date, onChange, ...wired }: { rule: RecurrenceView; date: string; onChange: (rule: RecurrenceView) => void } & Wired) {
  const mode = rule.count ? "count" : rule.until ? "until" : "never";
  const { count: _count, until: _until, ...open } = rule;
  return (
    <div className="flex gap-2">
      <div className="min-w-0 flex-1">
        <PlainSelect
          {...wired}
          value={mode}
          options={[
            { value: "never", label: "Never" },
            { value: "until", label: "On a date" },
            { value: "count", label: "After" },
          ]}
          onChange={(next) =>
            onChange(next === "count" ? { ...open, count: 10 } : next === "until" ? { ...open, until: shiftDayKey(date || new Date().toISOString().slice(0, 10), 90) } : open)
          }
        />
      </div>
      {mode === "until" ? (
        <input type="date" aria-label="Last date" value={rule.until} min={date} onChange={(event) => event.target.value && onChange({ ...open, until: event.target.value })} className={cn(inputControlClass, "h-9 flex-1 px-3")} />
      ) : mode === "count" ? (
        <span className="flex items-center gap-2 text-body">
          <input
            type="number"
            aria-label="Number of times"
            min={1}
            max={730}
            value={rule.count}
            onChange={(event) => onChange({ ...open, count: Math.min(730, Math.max(1, Number(event.target.value) || 1)) })}
            className={cn(inputControlClass, "h-9 w-20 px-3 tabular-nums")}
          />
          times
        </span>
      ) : null}
    </div>
  );
}

export function Reminders({ id, value, onChange }: { id: string; value: number[]; onChange: (value: number[]) => void }) {
  const [custom, setCustom] = React.useState<string | null>(null);
  const left = REMINDERS.filter((minutes) => !value.includes(minutes));
  const add = (minutes: number) => {
    if (Number.isInteger(minutes) && minutes >= 0 && minutes <= 20_160 && !value.includes(minutes)) onChange([...value, minutes].sort((a, b) => b - a));
    setCustom(null);
  };
  return (
    <div className="space-y-1.5">
      <p id={`${id}-reminders`} className="text-sm font-medium">
        Reminders
      </p>
      <ul className="space-y-1" aria-labelledby={`${id}-reminders`}>
        {value.map((minutes) => (
          <li key={minutes} className="flex h-9 items-center justify-between rounded-lg border pl-3 pr-1 text-body">
            {reminderText(minutes)}
            <Button variant="ghost" size="icon-xs" aria-label={`Remove reminder ${reminderText(minutes).toLowerCase()}`} onClick={() => onChange(value.filter((item) => item !== minutes))}>
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ul>
      {custom !== null ? (
        <div className="flex items-center gap-2 text-body">
          <input
            autoFocus
            type="number"
            min={0}
            max={20160}
            aria-label="Minutes before the start"
            value={custom}
            onChange={(event) => setCustom(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              add(Number(custom || NaN));
            }}
            className={cn(inputControlClass, "h-9 w-24 px-3 tabular-nums")}
          />
          min before
          <Button variant="outline" size="xs" onClick={() => add(Number(custom || NaN))}>
            Add
          </Button>
        </div>
      ) : value.length < 5 ? (
        <Select value="" onValueChange={(next) => (next === "custom" ? setCustom("15") : add(Number(next)))}>
          <SelectTrigger aria-label="Add a reminder">
            <SelectValue placeholder={value.length ? "Add another" : "Add a reminder"} />
          </SelectTrigger>
          <SelectContent>
            {left.map((minutes) => (
              <SelectItem key={minutes} value={String(minutes)}>
                {reminderText(minutes)}
              </SelectItem>
            ))}
            <SelectItem value="custom">Custom</SelectItem>
          </SelectContent>
        </Select>
      ) : null}
    </div>
  );
}

function Agenda({ items, onChange, onDraft, drafting }: { items: string[]; onChange: (items: string[]) => void; onDraft?: () => void; drafting: boolean }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <p className="text-sm font-medium">Agenda</p>
        {onDraft ? (
          <Button variant="ghost" size="xs" loading={drafting} onClick={onDraft}>
            {drafting ? null : <Sparkles aria-hidden="true" />} Suggest items
          </Button>
        ) : null}
      </div>
      <ol className="space-y-1.5">
        {items.map((item, index) => (
          <li key={index} className="flex items-center gap-2">
            <span aria-hidden="true" className="w-4 text-right text-caption tabular-nums text-subtle-foreground">
              {index + 1}
            </span>
            <input
              value={item}
              maxLength={200}
              aria-label={`Agenda item ${index + 1}`}
              onChange={(event) => onChange(items.map((old, position) => (position === index ? event.target.value : old)))}
              className={cn(inputControlClass, "h-9 px-3")}
            />
            <Button variant="ghost" size="icon-sm" aria-label={`Remove agenda item ${index + 1}`} onClick={() => onChange(items.filter((_, position) => position !== index))}>
              <X aria-hidden="true" />
            </Button>
          </li>
        ))}
      </ol>
      {items.length < 30 ? (
        <Button variant="ghost" size="xs" onClick={() => onChange([...items, ""])}>
          <Plus aria-hidden="true" /> Add item
        </Button>
      ) : null}
    </div>
  );
}
