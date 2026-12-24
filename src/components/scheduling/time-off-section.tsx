"use client";

import * as React from "react";
import { Plus, X } from "lucide-react";
import { deleteExceptionAction, saveExceptionAction } from "@/app/(app)/settings/scheduling/actions";
import { PlainSelect } from "@/components/calendar/event-editor";
import { dayText, timeText } from "@/components/calendar/format";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { dayKeyInZone, dayKeyMinuteToUtc, minutesOfDayInZone, shiftDayKey } from "@/lib/calendar/tz";
import { SectionHeader } from "./section-header";
import { fromTime, type TimeOffView } from "./types";
import { useSave } from "./use-save";

const KINDS = [
  { value: "time-off", label: "Time off" },
  { value: "holiday", label: "Holiday" },
  { value: "busy", label: "Busy" },
  { value: "free", label: "Extra hours" },
];

function describe(item: TimeOffView, zone: string, hour12: boolean): string {
  const start = new Date(item.startUtc);
  const end = new Date(item.endUtc);
  const wholeDays = minutesOfDayInZone(start, zone) === 0 && minutesOfDayInZone(end, zone) === 0;
  const from = dayKeyInZone(start, zone);
  const to = dayKeyInZone(wholeDays ? new Date(end.getTime() - 1) : end, zone);
  const day = (key: string) => dayText(key, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const time = (value: Date) => timeText(value, { zone, hour12 });
  if (wholeDays) return from === to ? day(from) : `${day(from)} to ${day(to)}`;
  return from === to ? `${day(from)}, ${time(start)} to ${time(end)}` : `${day(from)}, ${time(start)} to ${day(to)}, ${time(end)}`;
}

export function TimeOffSection({ items, zone, hour12 }: { items: TimeOffView[]; zone: string; hour12: boolean }) {
  const [adding, setAdding] = React.useState(false);
  const { save, saving } = useSave();
  return (
    <section aria-labelledby="time-off-title">
      <SectionHeader
        id="time-off-title"
        title="Time off and exceptions"
        description="Days that differ from your weekly hours."
        action={
          <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" /> Add
          </Button>
        }
      />
      {items.length === 0 ? (
        <p className="border-y py-4 text-body text-muted-foreground">Nothing planned.</p>
      ) : (
        <ul className="divide-y border-y">
          {items.map((item) => {
            const kind = KINDS.find((option) => option.value === item.kind)?.label ?? "Busy";
            return (
              <li key={item.id} className="flex items-center gap-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-body font-semibold">{item.title || kind}</p>
                  <p className="text-body text-muted-foreground">
                    {describe(item, zone, hour12)}
                    {item.title ? `, ${kind.toLowerCase()}` : ""}
                  </p>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label={`Remove ${item.title || kind}`} disabled={saving} onClick={() => void save(() => deleteExceptionAction(item.id), "Removed")}>
                  <X aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {adding ? <TimeOffDialog zone={zone} onClose={() => setAdding(false)} /> : null}
    </section>
  );
}

function TimeOffDialog({ zone, onClose }: { zone: string; onClose: () => void }) {
  const id = React.useId();
  const { save, saving } = useSave();
  const [form, setForm] = React.useState(() => {
    const today = dayKeyInZone(new Date(), zone);
    return { kind: "time-off", title: "", from: today, to: today, allDay: true, start: "09:00", end: "17:00" };
  });
  const set = (patch: Partial<typeof form>) => setForm((current) => ({ ...current, ...patch }));
  const valid = form.from && form.to;
  const start = valid ? dayKeyMinuteToUtc(form.from, form.allDay ? 0 : fromTime(form.start), zone) : null;
  const end = valid ? (form.allDay ? dayKeyMinuteToUtc(shiftDayKey(form.to, 1), 0, zone) : dayKeyMinuteToUtc(form.to, fromTime(form.end), zone)) : null;
  const wrong = !start || !end || end <= start;

  return (
    <Dialog open onOpenChange={(open) => (open || saving ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add an exception</DialogTitle>
          <DialogDescription>Meetings already in your calendar stay where they are.</DialogDescription>
        </DialogHeader>
        <form
          id={id}
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (wrong) return;
            const input = { kind: form.kind, title: form.title, startUtc: start.toISOString(), endUtc: end.toISOString() };
            if (await save(() => saveExceptionAction(input), "Exception added")) onClose();
          }}
        >
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Type" htmlFor={`${id}-kind`}>
              <PlainSelect value={form.kind} options={KINDS} onChange={(kind) => set({ kind })} />
            </Field>
            <Field label="Name" htmlFor={`${id}-title`} optional>
              <Input value={form.title} maxLength={120} onChange={(event) => set({ title: event.target.value })} />
            </Field>
          </div>
          <label className="flex items-center gap-3 text-body" htmlFor={`${id}-all`}>
            <Switch id={`${id}-all`} checked={form.allDay} onCheckedChange={(allDay) => set({ allDay })} /> Whole days
          </label>
          <div className="flex items-end gap-2">
            <Field label="From" htmlFor={`${id}-from`} className="flex-1">
              <Input type="date" value={form.from} onChange={(event) => set({ from: event.target.value, to: event.target.value > form.to ? event.target.value : form.to })} />
            </Field>
            {form.allDay ? null : (
              <Input type="time" aria-label="Start time" className="w-32" value={form.start} onChange={(event) => event.target.value && set({ start: event.target.value })} />
            )}
          </div>
          <div>
            <div className="flex items-end gap-2">
              <Field label="Until" htmlFor={`${id}-to`} className="flex-1">
                <Input type="date" min={form.from} value={form.to} aria-invalid={wrong || undefined} aria-describedby={wrong ? `${id}-wrong` : undefined} onChange={(event) => set({ to: event.target.value })} />
              </Field>
              {form.allDay ? null : (
                <Input type="time" aria-label="End time" className="w-32" value={form.end} onChange={(event) => event.target.value && set({ end: event.target.value })} />
              )}
            </div>
            {wrong ? (
              <p id={`${id}-wrong`} role="alert" className="mt-1.5 text-xs font-medium text-danger-700">
                The end must be after the start.
              </p>
            ) : null}
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" form={id} loading={saving} disabled={wrong}>
            Add
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
