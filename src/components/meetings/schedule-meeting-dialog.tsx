"use client";

import { readPreferences } from "@/lib/meetings/preferences";
import * as React from "react";
import type { FormGuest } from "@/components/calendar/event-form";
import { PeopleInput } from "@/components/calendar/people-input";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SwitchRow } from "@/components/ui/switch";
import { displayZone, fromLocalInput, toLocalInput } from "@/lib/display-clock";
import type { HubData } from "@/lib/meetings/hub";

const FIELD = "h-9 w-full rounded-lg border bg-background px-2.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40";
const REPEATS = [
  { id: "", label: "Doesn't repeat", repeat: null },
  { id: "daily", label: "Every day", repeat: { freq: "daily", interval: 1 } },
  { id: "weekly", label: "Every week", repeat: { freq: "weekly", interval: 1 } },
  { id: "biweekly", label: "Every two weeks", repeat: { freq: "weekly", interval: 2 } },
  { id: "monthly", label: "Every month", repeat: { freq: "monthly", interval: 1 } },
] as const;

/** The next full hour, as the date and time fields want it. */
function soon(): { date: string; time: string } {
  const [date, time] = toLocalInput(new Date(Date.now() + 60 * 60_000)).split("T") as [string, string];
  return { date, time: `${time.slice(0, 2)}:00` };
}

/** Schedules a meeting with a room. It becomes an event in Calendar, which invites the people. */
export function ScheduleMeetingDialog({
  templates,
  onClose,
  onScheduled,
}: {
  templates: HubData["templates"];
  onClose: () => void;
  /** `invited` is how many people were asked to come. */
  onScheduled: (title: string, warnings: string[], invited: number) => void;
}) {
  const [form, setForm] = React.useState(() => ({
    title: "",
    purpose: "",
    kind: "team",
    ...soon(),
    duration: "30",
    repeat: "",
    agenda: "",
    // The person's usual choice, from Settings. The server adds the organization's rules.
    waitingRoom: readPreferences().waitingRoom,
    guestsAllowed: readPreferences().guests,
    passcode: "",
    guests: [] as FormGuest[],
  }));
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((current) => ({ ...current, [key]: value }));
  const template = templates.find((item) => item.id === form.kind);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const start = fromLocalInput(`${form.date}T${form.time}`);
    if (!start) return setError("Choose a date and a time.");
    setBusy(true);
    setError(null);
    const title = form.title.trim();
    const response = await fetch("/api/meetings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        purpose: form.purpose.trim(),
        kind: form.kind,
        startUtc: start.toISOString(),
        durationMinutes: Number(form.duration),
        timeZone: displayZone(),
        repeat: REPEATS.find((item) => item.id === form.repeat)?.repeat ?? null,
        agenda: form.agenda
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
        waitingRoomEnabled: form.waitingRoom,
        guestsAllowed: form.guestsAllowed,
        passcode: form.passcode.trim() || undefined,
        guests: form.guests.map(({ emailAddress, name, optional }) => ({ emailAddress, name, role: optional ? "optional" : "required" })),
      }),
    }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok: boolean; message?: string; warnings?: string[] } | null;
    setBusy(false);
    if (data?.ok) onScheduled(title, data.warnings ?? [], form.guests.length);
    else setError(data?.message ?? "The meeting couldn't be scheduled. Check your connection.");
  }

  const label = "space-y-1.5 text-sm font-medium";
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Schedule a meeting</DialogTitle>
          <DialogDescription>It goes into your calendar with a video room.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <label className={`block ${label}`}>
            Title
            <Input value={form.title} onChange={(event) => set("title", event.target.value)} maxLength={120} required autoFocus />
          </label>
          <label className={`block ${label}`}>
            What should come out of it?
            <Input value={form.purpose} onChange={(event) => set("purpose", event.target.value)} maxLength={280} placeholder="Optional" />
          </label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <label className={label}>
              Date
              <Input type="date" value={form.date} onChange={(event) => set("date", event.target.value)} required />
            </label>
            <label className={label}>
              Time
              <Input type="time" value={form.time} onChange={(event) => set("time", event.target.value)} required />
            </label>
            <label className={label}>
              Length
              <select value={form.duration} onChange={(event) => set("duration", event.target.value)} className={FIELD}>
                {[15, 30, 45, 60, 90, 120].map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {minutes} min
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              Repeats
              <select value={form.repeat} onChange={(event) => set("repeat", event.target.value)} className={FIELD}>
                {REPEATS.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
            <label className={`${label} sm:col-span-2`}>
              Kind of meeting
              <select value={form.kind} onChange={(event) => set("kind", event.target.value)} className={FIELD}>
                {templates.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className={label}>
            <label htmlFor="schedule-guests">People</label>
            <PeopleInput id="schedule-guests" guests={form.guests} onChange={(guests) => set("guests", guests)} />
            {form.guests.length > 0 ? <p className="text-caption font-normal text-muted-foreground">People with MeetingOS are told here, everyone gets an email from your mailbox.</p> : null}
          </div>
          <label className={`block ${label}`}>
            Agenda, one topic per line
            <textarea
              rows={3}
              value={form.agenda}
              onChange={(event) => set("agenda", event.target.value)}
              placeholder={template?.topics ? `Leave empty to start with the ${template.topics} usual topics for this kind` : "Optional"}
              className="w-full resize-y rounded-lg border bg-background px-2.5 py-2 text-sm font-normal outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
            />
          </label>
          <SwitchRow id="schedule-waiting" title="Waiting room" description="People you didn't invite wait until you let them in." checked={form.waitingRoom} onCheckedChange={(on) => set("waitingRoom", on)} />
          <SwitchRow id="schedule-guests" title="Guests without an account" description="They open the link in their browser and enter a name." checked={form.guestsAllowed} onCheckedChange={(on) => set("guestsAllowed", on)} />
          <label className={`block ${label}`}>
            Passcode
            <Input value={form.passcode} onChange={(event) => set("passcode", event.target.value)} minLength={4} maxLength={100} placeholder="Optional, at least 4 characters" autoComplete="off" />
          </label>
          {error ? (
            <p role="alert" className="text-sm text-danger-700">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Scheduling…" : form.guests.length > 0 ? "Schedule and invite" : "Schedule"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
