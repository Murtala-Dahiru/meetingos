"use client";

import * as React from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import type { ContactProfile } from "@/lib/server/people/profile";
import { FormDialog } from "./form-dialog";
import { ColorPicker, send } from "./shared";
import { TagPicker, useOptions } from "./tags";

type Values = { name: string; emailAddress: string; title: string; organization: string; phone: string; location: string; website: string; avatarToken: string; tagIds: string[]; note: string };

/** Adds a person, or edits one. Only what changed is sent. */
export function ContactFormDialog({ profile, onClose, onSaved }: { profile?: ContactProfile; onClose: () => void; onSaved: (contactId: string) => void }) {
  const contact = profile?.contact;
  const initial = React.useMemo<Values>(
    () => ({
      name: contact?.name ?? "",
      emailAddress: contact?.emailAddress ?? "",
      title: contact?.title ?? "",
      organization: contact?.organization ?? "",
      phone: contact?.phone ?? "",
      location: contact?.location ?? "",
      website: contact?.website ?? "",
      avatarToken: contact?.avatarToken ?? "brand",
      tagIds: profile?.tags.map((tag) => tag.id) ?? [],
      note: "",
    }),
    [contact, profile],
  );
  const [values, setValues] = React.useState(initial);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; contactId?: string } | null>(null);
  const { options, load } = useOptions();
  const set = <K extends keyof Values>(key: K, value: Values[K]) => setValues((current) => ({ ...current, [key]: value }));
  const text = (key: "name" | "emailAddress" | "title" | "organization" | "phone" | "location" | "website") => ({ value: values[key], onChange: (event: React.ChangeEvent<HTMLInputElement>) => set(key, event.target.value) });

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const { note, ...fields } = values;
    const changed = Object.fromEntries(Object.entries(fields).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(initial[key as keyof Values])));
    const result = contact
      ? Object.keys(changed).length === 0
        ? ({ ok: true, contactId: contact.id } as const)
        : await send<{ contactId?: string }>(`/api/people/${contact.id}`, { method: "PATCH", body: changed })
      : await send<{ contactId?: string }>("/api/people", { body: { ...fields, note } });
    setSaving(false);
    if (!result.ok) return setError(result);
    onClose();
    onSaved(contact?.id ?? result.contactId!);
  }

  return (
    <FormDialog title={contact ? "Edit person" : "New person"} values={values} className="max-w-xl" onClose={onClose}>
        <form onSubmit={submit} className="space-y-4">
        <datalist id="person-orgs">{options?.organizations.map((item) => <option key={item.id} value={item.name} />)}</datalist>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="person-name"><Input id="person-name" autoFocus required maxLength={120} autoComplete="off" {...text("name")} /></Field>
            <Field label="Email" htmlFor="person-email"><Input id="person-email" type="email" required maxLength={320} autoComplete="off" {...text("emailAddress")} /></Field>
            <Field label="Job title" htmlFor="person-title" optional><Input id="person-title" maxLength={120} autoComplete="off" {...text("title")} /></Field>
            <Field label="Organization" htmlFor="person-org" optional>
              <Input id="person-org" list="person-orgs" maxLength={160} autoComplete="off" {...text("organization")} />
            </Field>
            <Field label="Phone" htmlFor="person-phone" optional><Input id="person-phone" type="tel" maxLength={40} autoComplete="off" {...text("phone")} /></Field>
            <Field label="Location" htmlFor="person-location" optional><Input id="person-location" maxLength={120} autoComplete="off" {...text("location")} /></Field>
            <Field label="Website" htmlFor="person-website" optional className="sm:col-span-2"><Input id="person-website" inputMode="url" maxLength={300} autoComplete="off" {...text("website")} /></Field>
          </div>
          <Field label="Tags" htmlFor="tag-entry" optional><TagPicker options={options} value={values.tagIds} onChange={(ids) => set("tagIds", ids)} onCreated={load} /></Field>
          {contact ? (
            <Field label="Color" htmlFor="person-color"><ColorPicker label="Color" value={values.avatarToken} onChange={(token) => set("avatarToken", token)} /></Field>
          ) : (
            <Field label="Private note" htmlFor="person-note" optional><Textarea id="person-note" rows={3} maxLength={8000} placeholder="How you met, what to remember" value={values.note} onChange={(event) => set("note", event.target.value)} /></Field>
          )}
          {error ? (
            <p role="alert" className="text-[13px] leading-5 text-danger-700">
              {error.message}{" "}
              {error.contactId && error.contactId !== contact?.id ? <Link href={`/people/${error.contactId}`} onClick={onClose} className="font-medium underline underline-offset-4">Open that person</Link> : null}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={saving} disabled={!values.name.trim() || !values.emailAddress.trim()}>{contact ? "Save" : "Add person"}</Button>
          </DialogFooter>
        </form>
    </FormDialog>
  );
}
