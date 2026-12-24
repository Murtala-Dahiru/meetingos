"use client";

import * as React from "react";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { api, uploadPhoto } from "@/lib/communicate/client";
import { formatTimezoneLabel, timezones } from "@/lib/config";
import { StepHeading } from "./step-heading";

export interface ProfileValues {
  name: string;
  title: string;
  handle: string;
  timeZone: string;
}

export function ProfileStep({ heading, photo, values, onChange, conflict }: { heading: React.Ref<HTMLHeadingElement>; photo: string | null; values: ProfileValues; onChange: React.Dispatch<React.SetStateAction<ProfileValues>>; conflict: string | null }) {
  const set = (patch: Partial<ProfileValues>) => onChange((current) => ({ ...current, ...patch }));

  // The device knows the zone. Only filled in where the person never chose one.
  React.useEffect(() => {
    onChange((current) => (current.timeZone ? current : { ...current, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" }));
  }, [onChange]);
  const zones = values.timeZone && !timezones.includes(values.timeZone) ? [values.timeZone, ...timezones] : timezones;

  return (
    <>
      <StepHeading ref={heading} title="How should people see you?">This is what colleagues and guests see in meetings, messages and invitations.</StepHeading>
      <div className="mt-9 space-y-6">
        <Photo name={values.name} initial={photo} />
        <Field label="Full name" htmlFor="setup-name" required>
          <Input autoComplete="name" required maxLength={120} value={values.name} onChange={(event) => set({ name: event.target.value })} />
        </Field>
        <Field label="Job title" htmlFor="setup-title" optional>
          <Input autoComplete="organization-title" maxLength={120} value={values.title} onChange={(event) => set({ title: event.target.value })} />
        </Field>
        <Field label="Username" htmlFor="setup-handle" error={conflict} description="People find you with @ and this name. You can keep the one we made.">
          <Input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={31} value={values.handle} onChange={(event) => set({ handle: event.target.value })} />
        </Field>
        <Field label="Time zone" htmlFor="setup-zone" description="From your device. Your calendar and booking times use it.">
          <Select value={values.timeZone} onValueChange={(timeZone) => set({ timeZone })}>
            <SelectTrigger id="setup-zone"><SelectValue placeholder="Select a time zone" /></SelectTrigger>
            <SelectContent>{zones.map((zone) => <SelectItem key={zone} value={zone}>{formatTimezoneLabel(zone)}</SelectItem>)}</SelectContent>
          </Select>
        </Field>
      </div>
    </>
  );
}

/** Saved at once: a picture is not part of the form. */
function Photo({ name, initial }: { name: string; initial: string | null }) {
  const [photo, setPhoto] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const [problem, setProblem] = React.useState<string | null>(null);
  const picker = React.useRef<HTMLInputElement>(null);

  async function change(file: File | null) {
    setBusy(true);
    setProblem(null);
    const result = file ? await uploadPhoto(file) : await api("photo", { method: "DELETE" });
    setBusy(false);
    if (!result.ok) return setProblem(result.message);
    setPhoto(file ? (result as { data: { photo: string } }).data.photo : null);
  }
  return (
    <div className="flex items-center gap-4">
      <Avatar name={name || "?"} src={photo ?? undefined} className="size-16 text-xl" aria-hidden="true" />
      <div className="min-w-0 space-y-1.5">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" loading={busy} onClick={() => picker.current?.click()}>{photo ? "Change picture" : "Add a picture"}</Button>
          {photo ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => void change(null)}>Remove</Button> : null}
        </div>
        <p role={problem ? "alert" : undefined} className={problem ? "text-caption text-danger-700" : "text-caption text-muted-foreground"}>{problem ?? "Optional. Your initials are used without one."}</p>
        <input ref={picker} type="file" hidden accept="image/png,image/jpeg,image/webp,image/gif" aria-label="Choose a picture" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void change(file); }} />
      </div>
    </div>
  );
}
