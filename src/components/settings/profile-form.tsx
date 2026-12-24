"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { PhotoPicker } from "@/components/communicate/photo-picker";
import { refreshPeople } from "@/components/people/person-store";
import { send } from "@/components/people/shared";
import { SettingsSaveBar, SettingsSection, SettingsToggle } from "@/components/settings/ui";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { AUDIENCE_LABEL, AUDIENCES, handleProblem, type Audience } from "@/lib/people/identity";
import type { OwnProfile } from "@/lib/server/people/profiles";
import { validateName } from "@/lib/validation";

type Values = Omit<OwnProfile, "email" | "addresses">;
const valuesOf = ({ email: _email, addresses: _addresses, ...values }: OwnProfile): Values => values;

/** One's own profile, as others see it, and who sees which part. */
export function ProfileForm({ profile, part }: { profile: OwnProfile; part: "profile" | "people" }) {
  const router = useRouter();
  const { toast } = useToast();
  const [saved, setSaved] = React.useState(() => valuesOf(profile));
  const [values, setValues] = React.useState(saved);
  const [errors, setErrors] = React.useState<{ name?: string | null; handle?: string | null; form?: string | null }>({});
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((current) => ({ ...current, [key]: value }));
  const changes = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== saved[key as keyof Values]));
  const dirty = Object.keys(changes).length > 0;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const problems = { name: validateName(values.name), handle: handleProblem(values.handle) };
    setErrors(problems);
    if (problems.name || problems.handle || !dirty) return;
    setBusy(true);
    const result = await send("/api/people/me", { method: "PATCH", body: changes });
    setBusy(false);
    if (!result.ok) return setErrors(result.code === "conflict" ? { handle: result.message } : { form: result.message });
    const next = { ...values, handle: values.handle.trim().replace(/^@/, "").toLowerCase() };
    setSaved(next);
    setValues(next);
    refreshPeople();
    router.refresh();
    toast({ title: "Profile saved", variant: "success" });
  }

  const text = (key: "preferredName" | "title" | "organizationName" | "location" | "website" | "phone" | "headline", label: string, max: number, more: { description?: string; autoComplete?: string; type?: string } = {}) => (
    <Field label={label} htmlFor={`profile-${key}`} description={more.description} optional>
      <Input type={more.type} autoComplete={more.autoComplete ?? "off"} maxLength={max} value={values[key]} onChange={(event) => set(key, event.target.value)} />
    </Field>
  );
  const audience = (key: "aboutAudience" | "emailAudience" | "phoneAudience", label: string, description: string, choices: readonly Audience[] = AUDIENCES) => (
    <Field label={label} htmlFor={`profile-${key}`} description={description}>
      <Select value={values[key]} onValueChange={(value) => set(key, value as never)}>
        <SelectTrigger id={`profile-${key}`}><SelectValue /></SelectTrigger>
        <SelectContent>{choices.map((item) => <SelectItem key={item} value={item}>{AUDIENCE_LABEL[item]}</SelectItem>)}</SelectContent>
      </Select>
    </Field>
  );
  return (
    <form noValidate onSubmit={(event) => void save(event)}>
      {part === "profile" ? (
        <div className="space-y-11">
          <SettingsSection id="photo" title="Profile picture" description="Shown wherever your name is. Saved as soon as you choose it.">
            <div className="py-4"><PhotoPicker /></div>
          </SettingsSection>
          <SettingsSection id="about" title="Name and details" description={<>Who sees what is under <Link href="/settings/people#visibility" className="font-medium text-brand-700 underline-offset-4 hover:underline">People</Link>.</>}>
            <div className="space-y-5 py-5">
              <div className="grid items-start gap-5 sm:grid-cols-2">
                <Field label="Full name" htmlFor="profile-name" error={errors.name} description="The name people see everywhere."><Input autoComplete="name" maxLength={120} value={values.name} onChange={(event) => set("name", event.target.value)} /></Field>
                <Field label="Username" htmlFor="profile-handle" error={errors.handle} description="People find you with @ and this name."><Input autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={31} value={values.handle} onChange={(event) => set("handle", event.target.value)} /></Field>
                {text("preferredName", "What to call you", 60, { description: "Shown when it isn't your first name." })}
                {text("title", "Job title", 120, { autoComplete: "organization-title", description: "A title in an organization is shown first." })}
                {text("organizationName", "Company", 160, { autoComplete: "organization" })}
                {text("location", "Location", 120)}
                {text("website", "Website", 300, { type: "url", autoComplete: "url" })}
                {text("phone", "Phone", 40, { type: "tel", autoComplete: "tel" })}
              </div>
              {text("headline", "Headline", 140, { description: "One line on your profile card." })}
              <Field label="About you" htmlFor="profile-bio" optional><Textarea rows={4} maxLength={1000} value={values.bio} onChange={(event) => set("bio", event.target.value)} /></Field>
            </div>
          </SettingsSection>
        </div>
      ) : (
        <div className="space-y-11">
          <SettingsSection id="visibility" title="Who sees what" description="Your name, username and picture are visible to people you work, meet or talk with. A connection is somebody you both agreed to connect with; being in an address book is not enough.">
            <div className="grid gap-5 py-5 sm:grid-cols-2">
              {audience("aboutAudience", "Headline, about, location and website", "Colleagues share an organization with you.")}
              {audience("phoneAudience", "Phone number", "Never shown to anyone else.")}
              {audience("emailAudience", "Email address", `${profile.email}. Colleagues always see it in the member list.`, ["organization", "public"])}
            </div>
          </SettingsSection>
          <SettingsSection title="Being found">
            <SettingsToggle id="discoverable" title="Let people find me by my exact username or email address" description="Otherwise only people who already know you here find you." checked={values.discoverable} onChange={(value) => set("discoverable", value)} />
          </SettingsSection>
        </div>
      )}
      <SettingsSaveBar dirty={dirty} busy={busy} error={errors.form} onReset={() => { setValues(saved); setErrors({}); }} />
    </form>
  );
}

/** Mailboxes one connected prove their address. Used only after saying so. */
export function ProfileAddresses({ items }: { items: OwnProfile["addresses"] }) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function change(address: string, matchable: boolean) {
    setBusy(true);
    const result = await send("/api/people/me", { body: { address, matchable } });
    setBusy(false);
    setError(result.ok ? null : result.message);
    router.refresh();
  }
  return (
    <SettingsSection id="addresses" title="Other addresses of yours" description="From mailboxes you connected. If you choose one, contacts and invitations with that address lead to your profile.">
      <div className="space-y-4 py-4">
      {items.length === 0 ? <p className="text-[13px] text-muted-foreground">None yet. <Link href="/settings/inbox#mailboxes" className="font-medium text-brand-700 underline-offset-4 hover:underline">Connect a mailbox</Link> to add its address.</p> : null}
      {items.map((item) => <CheckboxLabel key={item.value} id={`address-${item.value}`} label={item.value} checked={item.matchable} disabled={busy} onCheckedChange={(value) => void change(item.value, value === true)} />)}
      {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
      </div>
    </SettingsSection>
  );
}
