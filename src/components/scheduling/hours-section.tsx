"use client";

import * as React from "react";
import { Copy, Plus, Trash2, X } from "lucide-react";
import { deleteAvailabilityProfileAction, saveAvailabilityProfileAction } from "@/app/(app)/settings/scheduling/actions";
import { PlainSelect } from "@/components/calendar/event-editor";
import { zoneName } from "@/components/calendar/format";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Drawer, DrawerBody, DrawerCloseButton, DrawerFooter, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { describeHours, rulesOverlap, type HoursRule } from "@/lib/calendar/hours";
import { listTimeZones } from "@/lib/calendar/tz";
import { SectionHeader } from "./section-header";
import { fromTime, toTime, type HoursView } from "./types";
import { useSave } from "./use-save";

const DAYS = [
  [1, "Monday"],
  [2, "Tuesday"],
  [3, "Wednesday"],
  [4, "Thursday"],
  [5, "Friday"],
  [6, "Saturday"],
  [0, "Sunday"],
] as const;

const minutes = (values: number[], none?: string) =>
  values.map((value) => ({ value: String(value), label: value === 0 && none ? none : value % 60 === 0 ? `${value / 60} h` : `${value} min` }));
/** Keeps a saved value selectable even when it isn't one of the usual ones. */
const including = (values: number[], current: number) => [...new Set([...values, current])].sort((a, b) => a - b);

const FRESH: Omit<HoursView, "id"> = {
  name: "",
  description: "",
  timeZone: null,
  bufferBeforeMinutes: 0,
  bufferAfterMinutes: 0,
  minimumNoticeHours: 2,
  maximumAdvanceDays: 30,
  dailyBookingLimit: null,
  slotStepMinutes: 15,
  preferredStartMinute: null,
  preferredEndMinute: null,
  isDefault: false,
  rules: [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMinute: 540, endMinute: 1020 })),
};

export function HoursSection({ hours, timeZone, hour12 }: { hours: HoursView[]; timeZone: string; hour12: boolean }) {
  const [editing, setEditing] = React.useState<HoursView | null>(null);
  return (
    <section aria-labelledby="hours-title">
      <SectionHeader
        id="hours-title"
        title="Working hours"
        description="When people can book you, and when suggestions look for time."
        action={
          <Button variant="outline" size="sm" onClick={() => setEditing({ id: "", ...FRESH })}>
            <Plus aria-hidden="true" /> New hours
          </Button>
        }
      />
      <ul className="divide-y border-y">
        {hours.map((item) => (
          <li key={item.id} className="flex items-start gap-4 py-4">
            <div className="min-w-0 flex-1">
              <p className="text-body font-semibold">
                {item.name}
                {item.isDefault ? <span className="ml-2 font-normal text-subtle-foreground">Default</span> : null}
              </p>
              {describeHours(item.rules, hour12).map((line) => (
                <p key={line} className="text-body text-muted-foreground">
                  {line}
                </p>
              ))}
              {item.rules.length === 0 ? <p className="text-body text-warning-700">No hours set, so nobody can book.</p> : null}
              <p className="mt-1 text-caption text-subtle-foreground">
                {[
                  `${zoneName(item.timeZone ?? timeZone)} time`,
                  `${item.minimumNoticeHours} h notice`,
                  `up to ${item.maximumAdvanceDays} days ahead`,
                  item.dailyBookingLimit ? `${item.dailyBookingLimit} a day at most` : null,
                ]
                  .filter(Boolean)
                  .join(", ")}
              </p>
            </div>
            <Button variant="outline" size="sm" aria-label={`Edit ${item.name}`} onClick={() => setEditing(item)}>
              Edit
            </Button>
          </li>
        ))}
      </ul>
      {editing ? <HoursEditor key={editing.id} initial={editing} timeZone={timeZone} onClose={() => setEditing(null)} /> : null}
    </section>
  );
}

function HoursEditor({ initial, timeZone, onClose }: { initial: HoursView; timeZone: string; onClose: () => void }) {
  const id = React.useId();
  const [form, setForm] = React.useState(initial);
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [removing, setRemoving] = React.useState(false);
  const { save, saving } = useSave();
  const set = (patch: Partial<HoursView>) => setForm((current) => ({ ...current, ...patch }));
  const overlap = rulesOverlap(form.rules);
  const zones = React.useMemo(
    () => [{ value: "", label: `My time zone (${zoneName(timeZone)})` }, ...listTimeZones().map((zone) => ({ value: zone, label: zone.replace(/_/g, " ") }))],
    [timeZone],
  );

  async function submit() {
    if (!form.name.trim()) {
      setNameError("Give these hours a name.");
      document.getElementById(`${id}-name`)?.focus();
      return;
    }
    const { id: profileId, ...input } = form;
    if (await save(() => saveAvailabilityProfileAction(profileId || null, input), "Hours saved")) onClose();
  }

  return (
    <Drawer open onOpenChange={(open) => (open || saving ? undefined : onClose())} className="sm:max-w-xl">
        <DrawerHeader className="flex-row items-center justify-between">
          <DrawerTitle>{initial.id ? "Edit hours" : "New hours"}</DrawerTitle>
          <DrawerCloseButton />
        </DrawerHeader>
        <DrawerBody className="space-y-6">
          <Field label="Name" htmlFor={`${id}-name`} error={nameError ?? undefined} required>
            <Input value={form.name} maxLength={80} placeholder="Client calls" onChange={(event) => { setNameError(null); set({ name: event.target.value }); }} />
          </Field>

          <fieldset>
            <legend className="text-sm font-medium">Weekly hours</legend>
            <div className="mt-2 divide-y border-y">
              {DAYS.map(([weekday, name]) => (
                <DayRow key={weekday} weekday={weekday} name={name} rules={form.rules} onChange={(rules) => set({ rules })} />
              ))}
            </div>
            {overlap ? (
              <p role="alert" className="mt-2 text-caption text-danger-700">
                Some hours overlap. Adjust them so each day&apos;s times are separate.
              </p>
            ) : null}
          </fieldset>

          <Field label="Time zone" htmlFor={`${id}-zone`} description="Follows you when you change your own zone, unless you choose one.">
            <Combobox value={form.timeZone ?? ""} options={zones} searchPlaceholder="Search time zones" onValueChange={(zone) => set({ timeZone: zone || null })} />
          </Field>

          <div className="grid gap-4 border-t pt-5 sm:grid-cols-2">
            <Field label="Break before" htmlFor={`${id}-before`}>
              <PlainSelect value={String(form.bufferBeforeMinutes)} options={minutes(including([0, 5, 10, 15, 30, 45, 60], form.bufferBeforeMinutes), "None")} onChange={(value) => set({ bufferBeforeMinutes: Number(value) })} />
            </Field>
            <Field label="Break after" htmlFor={`${id}-after`}>
              <PlainSelect value={String(form.bufferAfterMinutes)} options={minutes(including([0, 5, 10, 15, 30, 45, 60], form.bufferAfterMinutes), "None")} onChange={(value) => set({ bufferAfterMinutes: Number(value) })} />
            </Field>
            <Field label="Notice needed" htmlFor={`${id}-notice`}>
              <PlainSelect
                value={String(form.minimumNoticeHours)}
                options={including([0, 1, 2, 4, 8, 12, 24, 48, 72, 168], form.minimumNoticeHours).map((hours) => ({
                  value: String(hours),
                  label: hours === 0 ? "None" : hours >= 24 && hours % 24 === 0 ? `${hours / 24} ${hours === 24 ? "day" : "days"}` : `${hours} h`,
                }))}
                onChange={(value) => set({ minimumNoticeHours: Number(value) })}
              />
            </Field>
            <Field label="Bookable ahead" htmlFor={`${id}-ahead`}>
              <PlainSelect
                value={String(form.maximumAdvanceDays)}
                options={including([7, 14, 30, 60, 90, 120], form.maximumAdvanceDays).map((days) => ({ value: String(days), label: `${days} days` }))}
                onChange={(value) => set({ maximumAdvanceDays: Number(value) })}
              />
            </Field>
            <Field label="Bookings per day" htmlFor={`${id}-limit`}>
              <PlainSelect
                value={String(form.dailyBookingLimit ?? 0)}
                options={including([0, 1, 2, 3, 4, 5, 6, 8, 10], form.dailyBookingLimit ?? 0).map((limit) => ({ value: String(limit), label: limit ? `${limit} at most` : "No limit" }))}
                onChange={(value) => set({ dailyBookingLimit: Number(value) || null })}
              />
            </Field>
            <Field label="Offer a time every" htmlFor={`${id}-step`}>
              <PlainSelect value={String(form.slotStepMinutes)} options={minutes(including([5, 10, 15, 20, 30, 45, 60], form.slotStepMinutes))} onChange={(value) => set({ slotStepMinutes: Number(value) })} />
            </Field>
          </div>

          <div className="border-t pt-5">
            <label className="flex items-center justify-between gap-4 text-sm font-medium" htmlFor={`${id}-preferred`}>
              Prefer part of the day
              <Switch
                id={`${id}-preferred`}
                checked={form.preferredStartMinute !== null}
                onCheckedChange={(on) => set(on ? { preferredStartMinute: 600, preferredEndMinute: 960 } : { preferredStartMinute: null, preferredEndMinute: null })}
              />
            </label>
            <p className="mt-0.5 text-caption text-muted-foreground">Suggested times start here. Guests can still book all your hours.</p>
            {form.preferredStartMinute !== null && form.preferredEndMinute !== null ? (
              <div className="mt-3 flex items-center gap-2 text-body">
                <Input type="time" aria-label="Preferred from" className="w-28" value={toTime(form.preferredStartMinute)} onChange={(event) => event.target.value && set({ preferredStartMinute: fromTime(event.target.value) })} />
                to
                <Input type="time" aria-label="Preferred until" className="w-28" value={toTime(form.preferredEndMinute)} onChange={(event) => event.target.value && set({ preferredEndMinute: fromTime(event.target.value) || 1440 })} />
              </div>
            ) : null}
          </div>

          {initial.isDefault ? null : (
            <label className="flex items-center justify-between gap-4 border-t pt-5 text-sm font-medium" htmlFor={`${id}-default`}>
              Use as my default hours
              <Switch id={`${id}-default`} checked={form.isDefault} onCheckedChange={(isDefault) => set({ isDefault })} />
            </label>
          )}
        </DrawerBody>
        <DrawerFooter>
          {initial.id && !initial.isDefault ? (
            <Button variant="ghost" className="mr-auto" disabled={saving} onClick={() => setRemoving(true)}>
              <Trash2 aria-hidden="true" /> Delete
            </Button>
          ) : null}
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Cancel
          </Button>
          <Button loading={saving && !removing} disabled={overlap} onClick={() => void submit()}>
            Save hours
          </Button>
        </DrawerFooter>
        <ConfirmDialog
          open={removing}
          onOpenChange={setRemoving}
          title={`Delete “${initial.name}”?`}
          description="Existing bookings stay as they are."
          confirmLabel="Delete hours"
          tone="danger"
          loading={saving}
          onConfirm={async () => {
            if (await save(() => deleteAvailabilityProfileAction(initial.id), "Hours deleted")) onClose();
            else setRemoving(false);
          }}
        />
    </Drawer>
  );
}

function DayRow({ weekday, name, rules, onChange }: { weekday: number; name: string; rules: HoursRule[]; onChange: (rules: HoursRule[]) => void }) {
  const mine = rules.filter((rule) => rule.weekday === weekday);
  const others = rules.filter((rule) => rule.weekday !== weekday);
  const update = (next: Omit<HoursRule, "weekday">[]) => onChange([...others, ...next.map((rule) => ({ ...rule, weekday }))]);
  const add = () => {
    const last = mine.at(-1);
    // After the last window, or office hours on an empty day.
    const start = last && last.endMinute > last.startMinute && last.endMinute <= 1320 ? last.endMinute + 60 : 540;
    update([...mine, { startMinute: start, endMinute: last ? Math.min(start + 60, 1439) : 1020 }]);
  };
  return (
    <div className="flex flex-wrap items-start gap-x-3 gap-y-2 py-2.5 sm:flex-nowrap">
      <label className="flex h-9 w-32 shrink-0 items-center gap-2.5 text-body">
        <Switch checked={mine.length > 0} onCheckedChange={(on) => (on ? add() : update([]))} aria-label={name} />
        {name}
      </label>
      <div className="min-w-0 flex-1 space-y-2 max-sm:order-last max-sm:basis-full">
        {mine.length === 0 ? <p className="flex h-9 items-center text-body text-subtle-foreground">Unavailable</p> : null}
        {mine.map((rule, index) => {
          const change = (patch: Partial<HoursRule>) => update(mine.map((item, at) => (at === index ? { ...item, ...patch } : item)));
          return (
            <div key={index} className="flex flex-wrap items-center gap-2 text-body">
              <Input type="time" aria-label={`${name} from`} className="w-[6.75rem]" value={toTime(rule.startMinute)} onChange={(event) => event.target.value && change({ startMinute: fromTime(event.target.value) })} />
              <span className="text-muted-foreground">to</span>
              <Input type="time" aria-label={`${name} until`} className="w-[6.75rem]" value={toTime(rule.endMinute)} onChange={(event) => event.target.value && change({ endMinute: fromTime(event.target.value) })} />
              <Button variant="ghost" size="icon-xs" aria-label={`Remove ${name} ${toTime(rule.startMinute)} to ${toTime(rule.endMinute)}`} onClick={() => update(mine.filter((_, at) => at !== index))}>
                <X aria-hidden="true" />
              </Button>
              {rule.endMinute <= rule.startMinute ? <span className="text-caption text-muted-foreground">ends the next day</span> : null}
            </div>
          );
        })}
      </div>
      {mine.length > 0 ? (
        <div className="ml-auto flex h-9 items-center">
          <Button variant="ghost" size="icon-xs" aria-label={`Add hours on ${name}`} title="Add hours" onClick={add}>
            <Plus aria-hidden="true" />
          </Button>
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Copy ${name} to the other days that are on`}
            title="Copy to the other days that are on"
            onClick={() => {
              const active = new Set(rules.map((rule) => rule.weekday));
              onChange([...active].flatMap((day) => mine.map((rule) => ({ ...rule, weekday: day }))));
            }}
          >
            <Copy aria-hidden="true" />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
