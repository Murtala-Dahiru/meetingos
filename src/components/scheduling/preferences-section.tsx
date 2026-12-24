"use client";

import * as React from "react";
import { savePreferencesAction } from "@/app/(app)/settings/scheduling/actions";
import { PlainSelect, Reminders } from "@/components/calendar/event-editor";
import { durationText } from "@/components/calendar/format";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { listTimeZones, offsetLabel } from "@/lib/calendar/tz";
import { SectionHeader } from "./section-header";
import { fromTime, toTime, type SchedulingData } from "./types";
import { useSave } from "./use-save";

export function PreferencesSection({ data }: { data: SchedulingData }) {
  const id = React.useId();
  const [form, setForm] = React.useState(data.preferences);
  const { save, saving } = useSave();
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const dirty = JSON.stringify(form) !== JSON.stringify(data.preferences);
  const zones = React.useMemo(() => {
    const now = new Date();
    return listTimeZones().map((zone) => ({ value: zone, label: `${zone.replace(/_/g, " ")} (${offsetLabel(zone, now)})` }));
  }, []);
  const durations = [...new Set([15, 20, 25, 30, 45, 50, 60, 90, 120, form.defaultDurationMinutes])].sort((a, b) => a - b);

  return (
    <section aria-labelledby="preferences-title">
      <SectionHeader id="preferences-title" title="Calendar preferences" description="Starting points for new events. You can change them on each event." />
      <form
        className="space-y-6 border-t pt-5"
        onSubmit={(event) => {
          event.preventDefault();
          void save(() => savePreferencesAction(form), "Preferences saved");
        }}
      >
        <Field label="Time zone" htmlFor={`${id}-zone`} description="Your calendar, hours and reminders use this zone.">
          <Combobox value={form.timeZone} options={zones} searchPlaceholder="Search time zones" onValueChange={(timeZone) => set({ timeZone })} />
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Length of new events" htmlFor={`${id}-length`}>
            <PlainSelect value={String(form.defaultDurationMinutes)} options={durations.map((value) => ({ value: String(value), label: durationText(value) }))} onChange={(value) => set({ defaultDurationMinutes: Number(value) })} />
          </Field>
          <Field label="Save events and bookings to" htmlFor={`${id}-calendar`}>
            <PlainSelect
              value={form.defaultCalendarId ?? "internal"}
              options={[{ value: "internal", label: "MeetingOS" }, ...data.calendars.map((item) => ({ value: item.id, label: item.label }))]}
              onChange={(value) => set({ defaultCalendarId: value === "internal" ? null : value })}
            />
          </Field>
        </div>
        <div className="max-w-sm">
          <Reminders id={id} value={form.defaultReminders} onChange={(defaultReminders) => set({ defaultReminders })} />
        </div>

        <div className="border-t pt-5">
          <label className="flex items-center justify-between gap-4 text-sm font-medium" htmlFor={`${id}-quiet`}>
            Quiet hours
            <Switch id={`${id}-quiet`} checked={form.quietHoursEnabled} onCheckedChange={(quietHoursEnabled) => set({ quietHoursEnabled })} />
          </label>
          <p className="mt-0.5 text-caption text-muted-foreground">Reminders in this time wait until it ends, unless the meeting would be over.</p>
          {form.quietHoursEnabled ? (
            <div className="mt-3 flex items-center gap-2 text-body">
              <Input type="time" aria-label="Quiet from" className="w-28" value={toTime(form.quietStartMinute)} onChange={(event) => event.target.value && set({ quietStartMinute: fromTime(event.target.value) })} />
              to
              <Input type="time" aria-label="Quiet until" className="w-28" value={toTime(form.quietEndMinute)} onChange={(event) => event.target.value && set({ quietEndMinute: fromTime(event.target.value) })} />
            </div>
          ) : null}
        </div>

        <div className="border-t pt-5">
          <label className="flex items-center justify-between gap-4 text-sm font-medium" htmlFor={`${id}-share`}>
            Share free and busy times with my organizations
            <Switch id={`${id}-share`} checked={form.shareFreeBusy} onCheckedChange={(shareFreeBusy) => set({ shareFreeBusy })} />
          </label>
          <p className="mt-0.5 text-caption text-muted-foreground">Members can find times that suit you. They never see titles, guests or details.</p>
        </div>
        {data.mailService ? (
          <div className="border-t pt-5">
            <label className="flex items-center justify-between gap-4 text-sm font-medium" htmlFor={`${id}-emails`}>
              Email me about bookings
              <Switch id={`${id}-emails`} checked={form.bookingEmails} onCheckedChange={(bookingEmails) => set({ bookingEmails })} />
            </label>
            <p className="mt-0.5 text-caption text-muted-foreground">When a guest books, moves or cancels. You also see it in your notifications.</p>
          </div>
        ) : null}
        <Button type="submit" loading={saving} disabled={!dirty}>
          Save preferences
        </Button>
      </form>
    </section>
  );
}
