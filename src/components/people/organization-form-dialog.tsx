"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import type { OrganizationProfile } from "@/lib/server/people/organizations";
import { FormDialog } from "./form-dialog";
import { ColorPicker, send } from "./shared";
import { TagPicker, useOptions } from "./tags";

const FIELDS = [
  ["name", "Name", "text", 160],
  ["website", "Website", "text", 300],
  ["industry", "Industry", "text", 120],
  ["location", "Location", "text", 160],
  ["email", "Email", "email", 320],
  ["phone", "Phone", "tel", 40],
] as const;

export function OrganizationFormDialog({ organization, onClose, onSaved }: { organization?: OrganizationProfile["organization"]; onClose: () => void; onSaved: (id: string) => void }) {
  const { options, load } = useOptions();
  const [values, setValues] = React.useState({
    name: organization?.name ?? "",
    website: organization?.website ?? "",
    industry: organization?.industry ?? "",
    location: organization?.location ?? "",
    email: organization?.email ?? "",
    phone: organization?.phone ?? "",
    description: organization?.description ?? "",
    logoToken: organization?.logoToken ?? "brand",
    tagIds: organization?.tags.map((tag) => tag.id) ?? [],
  });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    const result = await send<{ organizationId?: string }>(organization ? `/api/people/organizations/${organization.id}` : "/api/people/organizations", { method: organization ? "PATCH" : "POST", body: values });
    setSaving(false);
    if (!result.ok) return setError(result.message);
    onClose();
    onSaved(organization?.id ?? result.organizationId!);
  }

  return (
    <FormDialog title={organization ? "Edit organization" : "New organization"} values={values} className="max-w-xl" onClose={onClose}>
        <form onSubmit={submit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            {FIELDS.map(([key, label, type, max]) => (
              <Field key={key} label={label} htmlFor={`org-${key}`} optional={key !== "name"}>
                <Input id={`org-${key}`} type={type} autoFocus={key === "name"} required={key === "name"} maxLength={max} autoComplete="off" placeholder={key === "website" ? "example.com" : undefined} value={values[key]} onChange={(event) => setValues({ ...values, [key]: event.target.value })} />
              </Field>
            ))}
          </div>
          <Field label="Description" htmlFor="org-description" optional><Textarea id="org-description" rows={3} maxLength={4000} value={values.description} onChange={(event) => setValues({ ...values, description: event.target.value })} /></Field>
          <Field label="Tags" htmlFor="tag-entry" optional><TagPicker options={options} value={values.tagIds} onChange={(tagIds) => setValues({ ...values, tagIds })} onCreated={load} /></Field>
          <Field label="Color" htmlFor="org-color"><ColorPicker label="Color" value={values.logoToken} onChange={(logoToken) => setValues({ ...values, logoToken })} /></Field>
          {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={saving} disabled={!values.name.trim()}>{organization ? "Save" : "Add organization"}</Button>
          </DialogFooter>
        </form>
    </FormDialog>
  );
}
