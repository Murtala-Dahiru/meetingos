"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal, Pencil, Plus, Trash2, X } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { DateField } from "@/components/ui/date-time";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { IDENTITY_LABELS, type TrackedField } from "@/lib/server/people/model";
import type { ContactProfile } from "@/lib/server/people/profile";
import type { PersonCard } from "@/lib/people/identity";
import { ProfileNotes } from "./notes";
import { contactOp, Day, linkClass, Quiet, Section } from "./shared";
import { useOptions } from "./tags";

const SOURCES: Record<string, string> = { manual: "Entered by you", import: "From an import", inbox: "Seen in mail", gmail: "Seen in Gmail", outlook: "Seen in Outlook", calendar: "Seen in Calendar", meeting: "Seen in a meeting", account: "From their account", invitation: "From an invitation", "google-contacts": "From Google Contacts", "outlook-contacts": "From Outlook contacts", vcard: "From a vCard" };
export const sourceName = (source: string) => SOURCES[source] ?? "Found automatically";
const month = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", year: "numeric", timeZone: "UTC" });

export function ProfileOverviewTab({ profile, card, onEdit }: { profile: ContactProfile; card: PersonCard; onEdit: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const { contact, identities } = profile;
  const [adding, setAdding] = React.useState(false);
  const origin = (field: TrackedField) => contact.fieldSources[field]?.source ?? contact.source;
  const facts = ([["title", "Job title"], ["phone", "Phone"], ["location", "Location"], ["website", "Website"]] as const).filter(([field]) => contact[field]);

  async function op(body: Record<string, unknown>, title: string) {
    const result = await contactOp(contact.id, body);
    toast(result.ok ? { title, variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    router.refresh();
  }

  return (
    <div className="space-y-9">
      {card.headline || card.bio ? (
        <Section title={`From ${card.name.split(" ")[0]}'s profile`}>
          <div className="py-3">
            {card.headline ? <p className="break-words text-body text-foreground">{card.headline}</p> : null}
            {card.bio ? <p className="mt-1 max-w-prose whitespace-pre-line break-words text-body text-muted-foreground">{card.bio}</p> : null}
          </div>
        </Section>
      ) : null}
      <ProfileNotes profile={profile} />

      <Section title="Addresses and phone numbers" action={<Button size="xs" variant="ghost" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add</Button>}>
        <ul className="divide-y">
          {identities.map((item) => (
            <li key={item.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 text-body text-foreground"><span className="min-w-0 break-all">{item.kind === "provider-id" ? "Account link" : item.value}</span>{item.isMain ? <Badge size="sm">Main</Badge> : null}</p>
                <p className="text-caption text-muted-foreground"><span className="capitalize">{item.label}</span>, {sourceName(item.source).toLowerCase()}{item.lastSeenAt ? <>, last seen <Day iso={item.lastSeenAt} /></> : null}</p>
              </div>
              {item.isMain ? null : <Button size="icon-xs" variant="ghost" aria-label={`Remove ${item.value}`} onClick={() => void op({ op: "remove-identity", identityId: item.id }, "Removed")}><X aria-hidden="true" /></Button>}
            </li>
          ))}
        </ul>
        <p className="border-t py-2.5 text-caption text-muted-foreground">Mail and meetings from any of these addresses count as {contact.name}.</p>
      </Section>

      <Section title="Details" action={<Button size="xs" variant="ghost" onClick={onEdit}><Pencil aria-hidden="true" /> Edit</Button>}>
        <dl className="divide-y">
          {facts.map(([field, label]) => (
            <div key={field} className="grid gap-x-4 py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)_auto]">
              <dt className="text-[13px] text-muted-foreground">{label}</dt>
              <dd className="break-words text-body text-foreground">{contact[field]}</dd>
              <dd className="text-caption text-muted-foreground">{sourceName(origin(field))}</dd>
            </div>
          ))}
          <div className="grid gap-x-4 py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)]">
            <dt className="text-[13px] text-muted-foreground">In People since</dt>
            <dd className="text-body text-foreground"><Day iso={contact.createdAt} /> <span className="text-caption text-muted-foreground">{sourceName(contact.source).toLowerCase()}</span></dd>
          </div>
        </dl>
      </Section>

      {adding ? <IdentityDialog contactId={contact.id} onClose={() => setAdding(false)} /> : null}
    </div>
  );
}

/** Where this contact works and worked, as the viewer recorded it. */
export function RolesSection({ profile }: { profile: ContactProfile }) {
  const router = useRouter();
  const { toast } = useToast();
  const { contact, affiliations } = profile;
  const [dialog, setDialog] = React.useState<"role" | ContactProfile["affiliations"][number] | null>(null);
  const roles = [...affiliations].sort((a, b) => Number(Boolean(a.endDate)) - Number(Boolean(b.endDate)) || Number(b.isPrimary) - Number(a.isPrimary) || (b.endDate ?? "").localeCompare(a.endDate ?? ""));
  async function op(body: Record<string, unknown>, title: string) {
    const result = await contactOp(contact.id, body);
    toast(result.ok ? { title, variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    router.refresh();
  }
  return (
    <>
      <Section title="Roles" action={<Button size="xs" variant="ghost" onClick={() => setDialog("role")}><Plus aria-hidden="true" /> Add</Button>}>
        {roles.length === 0 ? <Quiet>No organization recorded.</Quiet> : (
          <ul className="divide-y">
            {roles.map((role) => (
              <li key={role.id} className="flex items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-x-2 text-body text-foreground"><Link href={`/people/org/${role.organizationId}`} className={linkClass}>{role.organizationName}</Link>{role.isPrimary && !role.endDate && roles.length > 1 ? <Badge size="sm">Main</Badge> : null}</p>
                  <p className="text-caption text-muted-foreground">
                    {[role.title, role.endDate ? `${role.startDate ? `${month(role.startDate)} to ` : "Until "}${month(role.endDate)}` : role.startDate ? `Since ${month(role.startDate)}` : "Current"].filter(Boolean).join(", ")}
                  </p>
                </div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" aria-label={`Actions for ${role.organizationName}`}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-44">
                    <DropdownMenuItem onSelect={() => setDialog(role)}><Pencil aria-hidden="true" /> Edit role</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => void op({ op: "remove-affiliation", affiliationId: role.id }, "Role removed")}><Trash2 aria-hidden="true" /> Remove</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </li>
            ))}
          </ul>
        )}
      </Section>
      {dialog ? <RoleDialog contactId={contact.id} role={dialog === "role" ? undefined : dialog} onClose={() => setDialog(null)} /> : null}
    </>
  );
}

function useSubmit(contactId: string, onClose: () => void) {
  const router = useRouter();
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<{ message: string; contactId?: string } | null>(null);
  async function submit(body: Record<string, unknown>) {
    setSaving(true);
    const result = await contactOp(contactId, body);
    setSaving(false);
    if (!result.ok) return setError(result);
    onClose();
    router.refresh();
  }
  const problem = error ? <p role="alert" className="text-[13px] text-danger-700">{error.message} {error.contactId ? <Link href={`/people/${error.contactId}`} className="font-medium underline underline-offset-4">Open that person</Link> : null}</p> : null;
  return { saving, problem, submit };
}

function IdentityDialog({ contactId, onClose }: { contactId: string; onClose: () => void }) {
  const [kind, setKind] = React.useState("email");
  const [value, setValue] = React.useState("");
  const [label, setLabel] = React.useState("work");
  const { saving, problem, submit } = useSubmit(contactId, onClose);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent aria-describedby={undefined} className="max-w-md">
        <DialogHeader><DialogTitle>Add an address or number</DialogTitle></DialogHeader>
        <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void submit({ op: "add-identity", kind, value, label }); }}>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Type" htmlFor="identity-kind">
              <Select value={kind} onValueChange={setKind}><SelectTrigger id="identity-kind"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="email">Email</SelectItem><SelectItem value="phone">Phone</SelectItem></SelectContent></Select>
            </Field>
            <Field label="Label" htmlFor="identity-label">
              <Select value={label} onValueChange={setLabel}><SelectTrigger id="identity-label" className="capitalize"><SelectValue /></SelectTrigger><SelectContent>{IDENTITY_LABELS.map((item) => <SelectItem key={item} value={item} className="capitalize">{item}</SelectItem>)}</SelectContent></Select>
            </Field>
          </div>
          <Field label={kind === "email" ? "Email address" : "Phone number"} htmlFor="identity-value"><Input id="identity-value" type={kind === "email" ? "email" : "tel"} autoFocus required maxLength={320} value={value} onChange={(event) => setValue(event.target.value)} /></Field>
          {problem}
          <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={!value.trim()}>Add</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RoleDialog({ contactId, role, onClose }: { contactId: string; role?: ContactProfile["affiliations"][number]; onClose: () => void }) {
  const { options } = useOptions();
  const [values, setValues] = React.useState({ organizationName: role?.organizationName ?? "", title: role?.title ?? "", start: role?.startDate?.slice(0, 10) ?? "", end: role?.endDate?.slice(0, 10) ?? "", isPrimary: role?.isPrimary ?? false });
  const { saving, problem, submit } = useSubmit(contactId, onClose);
  const set = (changes: Partial<typeof values>) => setValues((current) => ({ ...current, ...changes }));
  const iso = (day: string) => (day ? `${day}T00:00:00.000Z` : null);
  const backwards = Boolean(values.start && values.end && values.end < values.start);
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent aria-describedby={undefined} className="max-w-md">
        <DialogHeader><DialogTitle>{role ? `Role at ${role.organizationName}` : "Add a role"}</DialogTitle></DialogHeader>
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            const shared = { title: values.title, startDate: iso(values.start), endDate: iso(values.end), isPrimary: values.isPrimary && !values.end };
            void submit(role ? { op: "update-affiliation", affiliationId: role.id, ...shared } : { op: "add-affiliation", organizationName: values.organizationName, ...shared });
          }}
        >
          {role ? null : (
            <Field label="Organization" htmlFor="role-org">
              <Input id="role-org" autoFocus required maxLength={160} list="role-orgs" autoComplete="off" value={values.organizationName} onChange={(event) => set({ organizationName: event.target.value })} />
              <datalist id="role-orgs">{options?.organizations.map((item) => <option key={item.id} value={item.name} />)}</datalist>
            </Field>
          )}
          <Field label="Title" htmlFor="role-title" optional><Input id="role-title" maxLength={120} value={values.title} onChange={(event) => set({ title: event.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="From" htmlFor="role-start" optional><DateField id="role-start" value={values.start} onChange={(event) => set({ start: event.target.value })} /></Field>
            <Field label="Until" htmlFor="role-end" optional error={backwards ? "Before the start" : null}><DateField id="role-end" value={values.end} onChange={(event) => set({ end: event.target.value })} /></Field>
          </div>
          {values.end ? null : <CheckboxLabel id="role-main" label="This is their main role" checked={values.isPrimary} onCheckedChange={(value) => set({ isPrimary: value === true })} />}
          {problem}
          <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={saving} disabled={backwards || (!role && !values.organizationName.trim())}>{role ? "Save" : "Add role"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
