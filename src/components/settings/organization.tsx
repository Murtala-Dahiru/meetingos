"use client";

import { copyText } from "@/lib/copy";
import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Building2, Copy, UserPlus } from "lucide-react";
import { CommunicateRules } from "@/components/communicate/settings-dialog";
import { PersonAvatar } from "@/components/communicate/shared";
import { PersonTrigger } from "@/components/people/person-popover";
import { request } from "@/components/settings/client";
import { orgApi } from "@/components/settings/org-api";
import { ZonePicker } from "@/components/settings/personal";
import { SettingsLink, SettingsPage, SettingsPermissionNotice, SettingsRow, SettingsSaveBar, SettingsSection, SettingsToggle, useServerValue } from "@/components/settings/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Combobox } from "@/components/ui/combobox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { LocalTime } from "@/components/ui/local-time";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import { useAccount, type OrgRole, type OrgSummary } from "@/lib/account-context";
import { organizationTypes } from "@/lib/config";
import type { SuspendedView } from "@/lib/server/orgs/service";
import type { OrgDirectory, OrgPerson } from "@/lib/server/people/teams";
import { parseDomains, type OrgPolicyView, type OrgProfileView } from "@/lib/settings/model";
import { validateEmail, validateOrganizationName } from "@/lib/validation";

const ROLE_LABEL: Record<OrgRole, string> = { owner: "Owner", admin: "Admin", member: "Member" };
const ONLY_ADMINS = "Only owners and admins of the organization can change this. You can read it.";

/* ─── Organization ──────────────────────────────────────────────────────── */

export function OrganizationSettings({ org, profile }: { org: OrgSummary; profile: OrgProfileView }) {
  const admin = org.role !== "member";
  return (
    <SettingsPage title={org.personal ? "Your workspace" : org.name} description={org.personal ? "A workspace for you alone. Make an organization to work with others." : "What the organization says about itself. Members see it."}>
      {admin ? null : <SettingsPermissionNotice>{ONLY_ADMINS}</SettingsPermissionNotice>}
      <LogoSection key={org.organizationId} org={org} initial={profile.logo} admin={admin} />
      <DetailsSection org={org} profile={profile} admin={admin} />
      <NewOrganization />
      {org.personal ? null : <DeleteOrganization org={org} />}
    </SettingsPage>
  );
}

/** Shrinks a picture in the browser, so a photo from a phone fits. */
async function small(file: File, most = 512): Promise<Blob> {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, most / Math.max(image.width, image.height));
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(image.width * scale)), height: Math.max(1, Math.round(image.height * scale)) });
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no picture"))), "image/png"));
}

function LogoSection({ org, initial, admin }: { org: OrgSummary; initial: string | null; admin: boolean }) {
  const router = useRouter();
  const [logo, setLogo] = React.useState(initial);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const file = React.useRef<HTMLInputElement>(null);
  const path = `/api/orgs/${org.organizationId}/logo`;
  async function finish(work: Promise<Response>) {
    const answer = (await work.then((response) => response.json()).catch(() => null)) as { ok: boolean; data?: { logo: string | null }; message?: string } | null;
    setBusy(false);
    if (!answer?.ok) return setError(answer?.message ?? "The picture couldn't be saved. Try again.");
    setLogo(answer.data!.logo);
    router.refresh();
  }
  async function choose(chosen: File | undefined) {
    if (!chosen) return;
    setBusy(true);
    setError(null);
    const picture = await small(chosen).catch(() => null);
    if (!picture) {
      setBusy(false);
      return setError("This file can't be read as a picture. Choose a PNG, JPEG or WebP.");
    }
    await finish(fetch(path, { method: "PUT", headers: { "Content-Type": picture.type }, body: picture }));
  }
  return (
    <SettingsSection id="logo" title="Logo">
      <div className="flex flex-wrap items-center gap-4 py-4">
        <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-2xl border bg-surface">
          {logo ? <Image src={logo} alt={`Logo of ${org.name}`} width={64} height={64} unoptimized className="size-full object-contain" /> : <Building2 className="size-6 text-subtle-foreground" aria-hidden="true" />}
        </span>
        <div className="min-w-0 flex-1">
          {admin ? (
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" loading={busy} onClick={() => file.current?.click()}>{logo ? "Change" : "Add a logo"}</Button>
              {logo ? <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => { setBusy(true); setError(null); void finish(fetch(path, { method: "DELETE" })); }}>Remove</Button> : null}
              <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" tabIndex={-1} aria-label="Logo file" onChange={(event) => { void choose(event.target.files?.[0]); event.target.value = ""; }} />
            </div>
          ) : null}
          <p className="mt-1.5 text-[13px] text-muted-foreground">Shown to members in MeetingOS. A square PNG works best.</p>
          {error ? <p role="alert" className="mt-1 text-[13px] text-danger-700">{error}</p> : null}
        </div>
      </div>
    </SettingsSection>
  );
}

let countries: { value: string; label: string }[] | null = null;
function countryList() {
  if (countries) return countries;
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const out: { value: string; label: string }[] = [];
  for (let a = 65; a <= 90; a += 1) for (let b = 65; b <= 90; b += 1) {
    const code = String.fromCharCode(a, b);
    const name = names.of(code);
    // Unused codes come back as they are; the rest of the list is groups and retired names.
    if (name && name !== code && !["AC", "AN", "BU", "CP", "CS", "DD", "DG", "DY", "EA", "EU", "EZ", "FX", "HV", "IC", "NH", "QO", "QU", "RH", "SU", "TA", "TP", "UK", "UN", "VD", "XA", "XB", "YD", "YU", "ZR", "ZZ"].includes(code)) out.push({ value: code, label: name });
  }
  return (countries = out.sort((x, y) => x.label.localeCompare(y.label)));
}

function DetailsSection({ org, profile, admin }: { org: OrgSummary; profile: OrgProfileView; admin: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const [saved, setSaved] = React.useState({ name: org.name, type: profile.type, description: profile.description, website: profile.website, country: profile.country, timeZone: profile.timeZone });
  const [values, setValues] = React.useState(saved);
  const [error, setError] = React.useState<string | null>(null);
  const [nameError, setNameError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const set = <K extends keyof typeof values>(key: K, value: string) => setValues((current) => ({ ...current, [key]: value }));
  const changed = Object.fromEntries(Object.entries(values).filter(([key, value]) => value !== saved[key as keyof typeof saved])) as Partial<typeof values>;

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const problem = validateOrganizationName(values.name);
    setNameError(problem);
    setError(null);
    if (problem) return;
    setBusy(true);
    const { name, ...details } = changed;
    if (name !== undefined) {
      const result = await orgApi(`/api/orgs/${org.organizationId}`, { method: "PATCH", body: { name } });
      if (!result.ok) {
        setBusy(false);
        return setNameError(result.message);
      }
      setSaved((current) => ({ ...current, name: values.name }));
    }
    if (Object.keys(details).length > 0) {
      const result = await orgApi<OrgProfileView>(`/api/orgs/${org.organizationId}/profile`, { method: "PATCH", body: details });
      if (!result.ok) {
        setBusy(false);
        return setError(result.message);
      }
      const { logo: _logo, ...now } = result.data;
      setSaved({ name: values.name, ...now });
      setValues((current) => ({ ...current, ...now }));
    }
    setBusy(false);
    toast({ title: "Organization saved", variant: "success" });
    router.refresh();
  }

  return (
    <form noValidate onSubmit={(event) => void save(event)}>
      <SettingsSection id="details" title="Details">
        <div className="space-y-5 py-5">
          <div id="org-name" tabIndex={-1} className="scroll-mt-20 rounded-lg outline-none data-[found=true]:bg-brand-50">
            <Field label="Name" htmlFor="organization-name" error={nameError}><Input maxLength={80} disabled={!admin} value={values.name} onChange={(event) => set("name", event.target.value)} /></Field>
          </div>
          {org.personal ? null : (
            <>
              <Field label="Description" htmlFor="organization-description" optional><Textarea rows={3} maxLength={600} disabled={!admin} value={values.description} onChange={(event) => set("description", event.target.value)} /></Field>
              <div className="grid items-start gap-5 sm:grid-cols-2">
                <Field label="Kind of organization" htmlFor="organization-type" optional>
                  <Select value={values.type} onValueChange={(type) => set("type", type)} disabled={!admin}><SelectTrigger id="organization-type"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{organizationTypes.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>
                </Field>
                <Field label="Website" htmlFor="organization-website" optional><Input type="url" inputMode="url" placeholder="example.com" disabled={!admin} value={values.website} onChange={(event) => set("website", event.target.value)} /></Field>
                <Field label="Country" htmlFor="organization-country" optional><Combobox disabled={!admin} value={values.country} onValueChange={(country) => set("country", country)} options={countryList()} placeholder="Choose" searchPlaceholder="Country" /></Field>
                <div className="space-y-1.5"><p className="text-sm font-medium text-foreground">Time zone</p><p className="text-xs text-subtle-foreground">Where the organization is at home. Each member keeps their own.</p>{admin ? <ZonePicker label="Time zone of the organization" value={values.timeZone || "UTC"} onChange={(zone) => set("timeZone", zone)} /> : <p className="text-body">{values.timeZone || "Not set"}</p>}</div>
              </div>
            </>
          )}
        </div>
      </SettingsSection>
      <SettingsSaveBar dirty={Object.keys(changed).length > 0} busy={busy} error={error} onReset={() => { setValues(saved); setError(null); setNameError(null); }} />
    </form>
  );
}

function NewOrganization() {
  const router = useRouter();
  const { toast } = useToast();
  const [name, setName] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function create(event: React.FormEvent) {
    event.preventDefault();
    const problem = validateOrganizationName(name);
    setError(problem);
    if (problem) return;
    setBusy(true);
    const result = await orgApi<{ id: string }>("/api/orgs", { method: "POST", body: { name } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setName("");
    toast({ title: "Organization created", description: "You're working in it now.", variant: "success" });
    router.refresh();
  }
  return (
    <SettingsSection id="new-organization" title="New organization" description="A separate workspace for a team or company. You'll be its owner, and nothing here changes.">
      <form noValidate onSubmit={(event) => void create(event)} className="flex flex-col gap-3 py-4 sm:max-w-lg sm:flex-row sm:items-end">
        <Field label="Name" htmlFor="new-organization-name" error={error} className="flex-1"><Input maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Button type="submit" variant="outline" loading={busy}>Create</Button>
      </form>
    </SettingsSection>
  );
}

function DeleteOrganization({ org }: { org: OrgSummary }) {
  const router = useRouter();
  const { toast } = useToast();
  const [confirm, setConfirm] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  if (org.role !== "owner") return <SettingsSection id="delete-organization" title="Delete organization"><p className="py-4 text-body text-muted-foreground">Only an owner can delete it. You can leave it under <Link href="/settings/account#organizations" className="font-medium text-brand-700 underline-offset-4 hover:underline">Account</Link>.</p></SettingsSection>;
  async function remove(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await orgApi(`/api/orgs/${org.organizationId}`, { method: "DELETE", body: { confirmName: confirm } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    toast({ title: `${org.name} was deleted`, variant: "success" });
    router.push("/settings");
    router.refresh();
  }
  return (
    <SettingsSection id="delete-organization" title="Delete organization" description="Its meetings, calendar events, channels, teams and memberships go for everybody, for good.">
      <form onSubmit={(event) => void remove(event)} className="flex flex-col gap-3 py-4 sm:max-w-lg sm:flex-row sm:items-end">
        <Field label={`Type “${org.name}” to confirm`} htmlFor="delete-organization-name" error={error} className="flex-1"><Input autoComplete="off" value={confirm} onChange={(event) => setConfirm(event.target.value)} /></Field>
        <Button type="submit" variant="destructive" loading={busy} disabled={confirm.trim() !== org.name}>Delete for everybody</Button>
      </form>
    </SettingsSection>
  );
}

/* ─── Members ───────────────────────────────────────────────────────────── */

interface Invitation {
  id: string;
  email: string;
  role: OrgRole;
  status: string;
  expiresAt: string;
}
type Asked = { person: OrgPerson; action: "remove" | "suspend" } | { ended: SuspendedView } | null;

export function MemberSettings({ org, directory, suspended, invitations, domains }: { org: OrgSummary; directory: OrgDirectory; suspended: SuspendedView[]; invitations: Invitation[]; domains: string[] }) {
  const me = useAccount()?.id;
  const router = useRouter();
  const { toast } = useToast();
  const [busy, startTransition] = React.useTransition();
  const [asked, setAsked] = React.useState<Asked>(null);
  const [working, setWorking] = React.useState(false);
  const [inviting, setInviting] = React.useState(false);
  const [titled, setTitled] = React.useState<OrgPerson | null>(null);
  const [q, setQ] = React.useState("");
  const admin = org.role !== "member";
  const base = `/api/orgs/${org.organizationId}`;

  async function run(work: Promise<{ ok: true } | { ok: false; message: string }>, done: string) {
    setWorking(true);
    const result = await work;
    setWorking(false);
    setAsked(null);
    if (!result.ok) toast({ title: "Not changed", description: result.message, variant: "danger" });
    else {
      toast({ title: done, variant: "success" });
      startTransition(() => router.refresh());
    }
  }
  const hold = (userId: string, action: "suspend" | "reactivate" | "remove") => orgApi(`${base}/suspended`, { method: "POST", body: { userId, action } });
  const find = (event: React.FormEvent) => {
    event.preventDefault();
    startTransition(() => router.replace(q.trim() ? `/settings/members?q=${encodeURIComponent(q.trim())}` : "/settings/members", { scroll: false }));
  };

  return (
    <SettingsPage title="Members" description={`${directory.total} ${directory.total === 1 ? "person" : "people"} in ${org.name}.`}>
      {admin ? null : <SettingsPermissionNotice>{ONLY_ADMINS}</SettingsPermissionNotice>}
      <SettingsSection id="members" title="Members and roles" action={admin ? <Button type="button" size="sm" onClick={() => setInviting(true)}><UserPlus aria-hidden="true" /> Invite</Button> : undefined}>
        {directory.total > 10 || q ? <form role="search" onSubmit={find} className="flex max-w-sm gap-2 py-3"><Input aria-label="Find a member" placeholder="Name, email or team" value={q} onChange={(event) => setQ(event.target.value)} /><Button type="submit" variant="outline">Find</Button></form> : null}
        <ul aria-busy={busy} className="divide-y">
          {directory.people.map((person) => {
            const self = person.userId === me;
            const mayRole = !self && (org.role === "owner" || (org.role === "admin" && person.role !== "owner"));
            const mayEnd = !self && (org.role === "owner" || (org.role === "admin" && person.role === "member"));
            return (
              <li key={person.userId} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
                <PersonAvatar id={person.userId} name={person.name} size="sm" />
                <div className="min-w-0 flex-1 basis-44">
                  <PersonTrigger person={`u_${person.userId}`} name={person.name} className="text-body font-medium text-foreground underline-offset-4 hover:underline max-sm:-my-3 max-sm:py-3">{person.name}{self ? " (you)" : ""}</PersonTrigger>
                  <p className="break-words text-[13px] leading-5 text-muted-foreground">{[person.title, person.email, ...person.teams.map((team) => team.name)].filter(Boolean).join(", ")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 max-sm:w-full">
                  {mayRole ? (
                    <Select value={person.role} disabled={working} onValueChange={(role) => void run(orgApi(`${base}/members/${person.userId}`, { method: "PATCH", body: { role } }), "Role changed")}>
                      <SelectTrigger className="h-8 w-28 max-sm:h-11" aria-label={`Role of ${person.name}`}><SelectValue /></SelectTrigger>
                      <SelectContent>{(org.role === "owner" ? (["owner", "admin", "member"] as const) : (["admin", "member"] as const)).map((role) => <SelectItem key={role} value={role}>{ROLE_LABEL[role]}</SelectItem>)}</SelectContent>
                    </Select>
                  ) : <Badge>{ROLE_LABEL[person.role]}</Badge>}
                  {admin || self ? <Button type="button" size="sm" variant="ghost" className="max-sm:h-11" onClick={() => setTitled(person)}>Title</Button> : null}
                  {mayEnd ? <><Button type="button" size="sm" variant="ghost" className="max-sm:h-11" aria-label={`Suspend ${person.name}`} onClick={() => setAsked({ person, action: "suspend" })}>Suspend</Button><Button type="button" size="sm" variant="ghost" className="max-sm:h-11" aria-label={`Remove ${person.name}`} onClick={() => setAsked({ person, action: "remove" })}>Remove</Button></> : null}
                </div>
              </li>
            );
          })}
          {directory.people.length === 0 ? <li className="py-6 text-body text-muted-foreground">Nobody fits.</li> : null}
        </ul>
        {directory.total > directory.pageSize ? <p className="border-t py-3 text-[13px] text-muted-foreground">The first {directory.pageSize} are shown. Search for the others, or page through them under <Link href={`/people/workspace/${org.organizationId}`} className="font-medium text-brand-700 underline-offset-4 hover:underline">People</Link>.</p> : null}
      </SettingsSection>

      {admin ? (
        <>
          <SettingsSection id="invite" title="Invitations" description="Each link works once, for one address, and for 7 days.">
            {invitations.length === 0 ? <p className="py-4 text-body text-muted-foreground">Nobody is invited at the moment.</p> : (
              <ul className="divide-y">{invitations.map((item) => (
                <li key={item.id} className="flex flex-wrap items-center gap-3 py-3"><div className="min-w-0 flex-1 basis-44"><p className="break-all text-body font-medium">{item.email}</p><p className="text-[13px] text-muted-foreground">{ROLE_LABEL[item.role]}, until <LocalTime iso={item.expiresAt} options={{ day: "numeric", month: "long" }} /></p></div><Button type="button" size="sm" variant="ghost" disabled={working} onClick={() => void run(orgApi(`${base}/invitations/${item.id}`, { method: "DELETE" }), "Invitation withdrawn")}>Withdraw</Button></li>
              ))}</ul>
            )}
          </SettingsSection>
          <SettingsSection id="suspended" title="Suspended members" description="They keep their account but can't open anything of this organization. Their role, teams and channels wait for them.">
            {suspended.length === 0 ? <p className="py-4 text-body text-muted-foreground">Nobody is suspended.</p> : (
              <ul className="divide-y">{suspended.map((person) => (
                <li key={person.userId} className="flex flex-wrap items-center gap-3 py-3">
                  <div className="min-w-0 flex-1 basis-44"><p className="text-body font-medium">{person.name}</p><p className="break-words text-[13px] text-muted-foreground">{person.email}, {ROLE_LABEL[person.role].toLowerCase()}, since <LocalTime iso={person.since} options={{ day: "numeric", month: "long" }} /></p></div>
                  <Button type="button" size="sm" variant="outline" disabled={working} onClick={() => void run(hold(person.userId, "reactivate"), `${person.name} is back`)}>Reactivate</Button>
                  <Button type="button" size="sm" variant="ghost" disabled={working} onClick={() => setAsked({ ended: person })}>Remove</Button>
                </li>
              ))}</ul>
            )}
          </SettingsSection>
        </>
      ) : null}
      <Roles />

      <ConfirmDialog
        open={asked !== null}
        onOpenChange={(open) => !open && setAsked(null)}
        loading={working}
        tone="danger"
        title={!asked ? "" : "ended" in asked ? `Remove ${asked.ended.name} for good?` : asked.action === "remove" ? `Remove ${asked.person.name}?` : `Suspend ${asked.person.name}?`}
        description={!asked ? "" : "ended" in asked ? "Their place, teams and channels aren't kept any longer. You can invite them again." : asked.action === "remove" ? `They lose access to everything of ${org.name} at once, also in running calls. What they made stays.` : `They lose access to ${org.name} at once, until you reactivate them.`}
        confirmLabel={asked && "person" in asked && asked.action === "suspend" ? "Suspend" : "Remove"}
        onConfirm={() => {
          if (!asked) return;
          if ("ended" in asked) void run(hold(asked.ended.userId, "remove"), `${asked.ended.name} was removed`);
          else if (asked.action === "suspend") void run(hold(asked.person.userId, "suspend"), `${asked.person.name} is suspended`);
          else void run(orgApi(`${base}/members/${asked.person.userId}`, { method: "DELETE" }), `${asked.person.name} was removed`);
        }}
      />
      {inviting ? <InviteDialog org={org} domains={domains} onClose={() => { setInviting(false); router.refresh(); }} /> : null}
      {titled ? <TitleDialog org={org} person={titled} onClose={(saved) => { setTitled(null); if (saved) startTransition(() => router.refresh()); }} /> : null}
    </SettingsPage>
  );
}

function TitleDialog({ org, person, onClose }: { org: OrgSummary; person: OrgPerson; onClose: (saved: boolean) => void }) {
  const [title, setTitle] = React.useState(person.title ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    const result = await request(`/api/people/workspace/${org.organizationId}`, "POST", { action: "title", userId: person.userId, title });
    setBusy(false);
    if (result.ok) onClose(true);
    else setError(result.message);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose(false)}>
      <DialogContent className="max-w-sm">
        <DialogHeader><DialogTitle>Title of {person.name}</DialogTitle><DialogDescription>In {org.name}. Shown on their card instead of the title they gave themselves.</DialogDescription></DialogHeader>
        <form onSubmit={(event) => void save(event)} className="space-y-4">
          <Field label="Title" htmlFor="member-title" error={error}><Input autoFocus maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => onClose(false)}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function InviteDialog({ org, domains, onClose }: { org: OrgSummary; domains: string[]; onClose: () => void }) {
  const { toast } = useToast();
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<OrgRole>("member");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [made, setMade] = React.useState<{ inviteUrl: string; delivery: "sent" | "failed" | "manual" } | null>(null);
  const link = made?.inviteUrl ?? null;
  async function invite(event: React.FormEvent) {
    event.preventDefault();
    const problem = validateEmail(email);
    setError(problem);
    if (problem) return;
    setBusy(true);
    const result = await orgApi<{ inviteUrl: string; delivery: "sent" | "failed" | "manual" }>(`/api/orgs/${org.organizationId}/invitations`, { method: "POST", body: { email, role } });
    setBusy(false);
    if (!result.ok) return setError(result.message);
    setMade(result.data);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>Invite to {org.name}</DialogTitle><DialogDescription>{made?.delivery === "sent" ? `The invitation was mailed to ${email}. You can also send the link yourself.` : made?.delivery === "failed" ? "The invitation couldn't be mailed. Send the link yourself." : made ? "Send this link yourself." : "You get a link to pass on."} It works once, only for this address, and for 7 days.{!made && domains.length > 0 ? ` Only addresses at ${domains.join(", ")} can be invited.` : ""}</DialogDescription></DialogHeader>
        {link ? (
          <div className="space-y-4">
            <Field label="Invitation link" htmlFor="invite-link" description="Shown only now."><Input readOnly value={link} onFocus={(event) => event.currentTarget.select()} /></Field>
            <DialogFooter><Button type="button" variant="outline" onClick={() => void copyText(link).then((done) => toast(done ? { title: "Link copied", variant: "success" } : { title: "Not copied", description: "Select the link and copy it yourself.", variant: "danger" }))}><Copy aria-hidden="true" /> Copy</Button><Button type="button" onClick={onClose}>Done</Button></DialogFooter>
          </div>
        ) : (
          <form noValidate onSubmit={(event) => void invite(event)} className="space-y-4">
            <Field label="Email address" htmlFor="invite-email" error={error}><Input type="email" autoFocus autoComplete="off" value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
            <Field label="Role" htmlFor="invite-role"><Select value={role} onValueChange={(value) => setRole(value as OrgRole)}><SelectTrigger id="invite-role"><SelectValue /></SelectTrigger><SelectContent>{(org.role === "owner" ? (["member", "admin", "owner"] as const) : (["member", "admin"] as const)).map((item) => <SelectItem key={item} value={item}>{ROLE_LABEL[item]}</SelectItem>)}</SelectContent></Select></Field>
            <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Create the link</Button></DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

const ABILITIES: [string, boolean, boolean, boolean][] = [
  ["Meet, message, share calendars and contacts", true, true, true],
  ["Invite, suspend and remove members", true, true, false],
  ["Change roles below their own", true, true, false],
  ["Teams, rules, details and activity", true, true, false],
  ["Make or remove owners", true, false, false],
  ["Delete the organization", true, false, false],
];
function Roles() {
  const mark = (yes: boolean) => <td className="px-2 py-2.5 text-center">{yes ? "Yes" : <span className="text-subtle-foreground">No</span>}</td>;
  return (
    <SettingsSection id="roles" title="What each role may do" description="The server checks this with every change.">
      <table className="w-full text-body"><thead><tr className="text-caption text-muted-foreground"><th className="py-2 text-left font-medium"><span className="sr-only">What</span></th><th className="px-2 font-medium">Owner</th><th className="px-2 font-medium">Admin</th><th className="px-2 font-medium">Member</th></tr></thead><tbody>{ABILITIES.map(([what, ...who]) => <tr key={what} className="border-t"><th scope="row" className="py-2.5 pr-3 text-left font-normal">{what}</th>{who.map((yes, index) => <React.Fragment key={index}>{mark(yes)}</React.Fragment>)}</tr>)}</tbody></table>
    </SettingsSection>
  );
}

/* ─── Teams ─────────────────────────────────────────────────────────────── */

type Team = OrgDirectory["teams"][number];
export function TeamSettings({ org, teams }: { org: OrgSummary; teams: Team[] }) {
  const router = useRouter();
  const { toast } = useToast();
  const admin = org.role !== "member";
  const [editing, setEditing] = React.useState<Team | "new" | null>(null);
  const [open, setOpen] = React.useState<string | null>(null);
  const [leaving, setLeaving] = React.useState<Team | null>(null);
  const [busy, setBusy] = React.useState(false);
  const path = `/api/people/workspace/${org.organizationId}`;
  async function remove() {
    setBusy(true);
    const result = await request(path, "POST", { action: "delete-team", teamId: leaving!.id });
    setBusy(false);
    setLeaving(null);
    if (!result.ok) return toast({ title: "Not deleted", description: result.message, variant: "danger" });
    toast({ title: "Team deleted", variant: "success" });
    router.refresh();
  }
  return (
    <SettingsPage title="Teams" description={`Groups of people inside ${org.name}. They show on profiles and in the directory.`}>
      {admin ? null : <SettingsPermissionNotice>{ONLY_ADMINS}</SettingsPermissionNotice>}
      <SettingsSection id="teams" title="Teams" action={admin ? <Button type="button" size="sm" onClick={() => setEditing("new")}>New team</Button> : undefined}>
        {teams.length === 0 ? <p className="py-6 text-body text-muted-foreground">There is no team yet.</p> : (
          <ul className="divide-y">{teams.map((team) => (
            <li key={team.id} className="py-3">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <div className="min-w-0 flex-1 basis-44"><p className="text-body font-medium">{team.name}</p><p className="text-[13px] leading-5 text-muted-foreground">{team.members} {team.members === 1 ? "person" : "people"}{team.description ? `. ${team.description}` : ""}</p></div>
                <Button type="button" size="sm" variant="outline" aria-expanded={open === team.id} onClick={() => setOpen(open === team.id ? null : team.id)}>People</Button>
                {admin ? <><Button type="button" size="sm" variant="ghost" onClick={() => setEditing(team)}>Edit</Button><Button type="button" size="sm" variant="ghost" onClick={() => setLeaving(team)}>Delete</Button></> : null}
              </div>
              {open === team.id ? <TeamPeople org={org} team={team} admin={admin} onChange={() => router.refresh()} /> : null}
            </li>
          ))}</ul>
        )}
      </SettingsSection>
      {editing ? <TeamDialog org={org} team={editing === "new" ? null : editing} onClose={(saved) => { setEditing(null); if (saved) router.refresh(); }} /> : null}
      <ConfirmDialog open={leaving !== null} onOpenChange={(value) => !value && setLeaving(null)} title={`Delete the team ${leaving?.name}?`} description="Its people stay in the organization, and their channels and meetings aren't touched." confirmLabel="Delete team" tone="danger" loading={busy} onConfirm={() => void remove()} />
    </SettingsPage>
  );
}

function TeamDialog({ org, team, onClose }: { org: OrgSummary; team: Team | null; onClose: (saved: boolean) => void }) {
  const [name, setName] = React.useState(team?.name ?? "");
  const [description, setDescription] = React.useState(team?.description ?? "");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError("Enter a name for the team.");
    setBusy(true);
    const result = await request(`/api/people/workspace/${org.organizationId}`, "POST", { action: "save-team", ...(team ? { teamId: team.id } : {}), name, description });
    setBusy(false);
    if (result.ok) onClose(true);
    else setError(result.message);
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose(false)}>
      <DialogContent className="max-w-md">
        <DialogHeader><DialogTitle>{team ? "Edit team" : "New team"}</DialogTitle></DialogHeader>
        <form noValidate onSubmit={(event) => void save(event)} className="space-y-4">
          <Field label="Name" htmlFor="team-name" error={error}><Input autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></Field>
          <Field label="What it does" htmlFor="team-description" optional><Textarea rows={2} maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
          <DialogFooter><Button type="button" variant="outline" onClick={() => onClose(false)}>Cancel</Button><Button type="submit" loading={busy}>{team ? "Save" : "Create team"}</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function TeamPeople({ org, team, admin, onChange }: { org: OrgSummary; team: Team; admin: boolean; onChange: () => void }) {
  const path = `/api/people/workspace/${org.organizationId}`;
  const [people, setPeople] = React.useState<OrgPerson[] | null>(null);
  const [q, setQ] = React.useState("");
  const [found, setFound] = React.useState<OrgPerson[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [version, setVersion] = React.useState(0);
  React.useEffect(() => {
    let current = true;
    void request<OrgDirectory>(`${path}?team=${team.id}`).then((result) => {
      if (!current) return;
      if (result.ok) setPeople(result.people);
      else setError(result.message);
    });
    return () => {
      current = false;
    };
  }, [path, team.id, version]);
  React.useEffect(() => {
    if (!q.trim()) return;
    let current = true;
    const timer = setTimeout(() => void request<OrgDirectory>(`${path}?q=${encodeURIComponent(q.trim())}`).then((result) => current && result.ok && setFound(result.people)), 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [path, q]);
  async function seat(userId: string, change: { member: boolean; isLead?: boolean }) {
    setError(null);
    const result = await request(path, "POST", { action: "seat", teamId: team.id, userId, ...change });
    if (!result.ok) return setError(result.message);
    setQ("");
    setVersion((value) => value + 1);
    onChange();
  }
  const offers = q.trim() ? found.filter((person) => !people?.some((item) => item.userId === person.userId)).slice(0, 6) : [];
  return (
    <div className="mt-3 rounded-lg bg-surface px-3.5 py-3">
      {people === null ? <p className="text-[13px] text-muted-foreground">{error ? null : "Loading…"}</p> : people.length === 0 ? <p className="text-[13px] text-muted-foreground">Nobody is in this team yet.</p> : (
        <ul className="divide-y">{people.map((person) => {
          const lead = person.teams.find((item) => item.id === team.id)?.isLead ?? false;
          return <li key={person.userId} className="flex flex-wrap items-center gap-2 py-2"><span className="min-w-0 flex-1 basis-32 truncate text-body">{person.name}{lead ? <Badge className="ml-2">Lead</Badge> : null}</span>{admin ? <><Button type="button" size="sm" variant="ghost" onClick={() => void seat(person.userId, { member: true, isLead: !lead })}>{lead ? "Not lead" : "Make lead"}</Button><Button type="button" size="sm" variant="ghost" aria-label={`Take ${person.name} out of ${team.name}`} onClick={() => void seat(person.userId, { member: false })}>Take out</Button></> : null}</li>;
        })}</ul>
      )}
      {admin ? (
        <div className="mt-2 max-w-sm">
          <Input aria-label={`Add somebody to ${team.name}`} placeholder="Add somebody by name" value={q} onChange={(event) => setQ(event.target.value)} />
          {offers.length > 0 ? <ul className="mt-1 rounded-lg border bg-popover p-1">{offers.map((person) => <li key={person.userId}><button type="button" onClick={() => void seat(person.userId, { member: true })} className="flex min-h-9 w-full items-center justify-between gap-3 rounded-md px-2 text-left text-[13px] hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"><span className="truncate">{person.name}</span><span className="truncate text-muted-foreground">{person.email}</span></button></li>)}</ul> : null}
        </div>
      ) : null}
      {error ? <p role="alert" className="mt-2 text-[13px] text-danger-700">{error}</p> : null}
    </div>
  );
}

/* ─── Rules ─────────────────────────────────────────────────────────────── */

export function PolicySettings({ org, policy }: { org: OrgSummary; policy: OrgPolicyView }) {
  const save = React.useCallback((change: Partial<OrgPolicyView>) => orgApi(`/api/orgs/${org.organizationId}/policy`, { method: "PATCH", body: change }), [org.organizationId]);
  const [rules, change] = useServerValue(policy, save);
  const [domains, setDomains] = React.useState(policy.inviteDomains.join(", "));
  const [wrong, setWrong] = React.useState<string | null>(null);
  async function saveDomains(event: React.FormEvent) {
    event.preventDefault();
    const { domains: good, wrong: bad } = parseDomains(domains);
    setWrong(bad.length > 0 ? `“${bad[0]}” isn't a domain. Enter one like example.com.` : null);
    if (bad.length === 0 && (await change({ inviteDomains: good }))) setDomains(good.join(", "));
  }
  return (
    <SettingsPage title="Rules" description={`They apply to everybody who works in ${org.personal ? "this workspace" : org.name}, whatever people chose for themselves. Each change is noted under Activity.`}>
      <SettingsSection id="meeting-rules" title="Meetings">
        <SettingsToggle id="rule-guests" title="Guests without an account" description="Off: only people who are signed in can join." checked={rules.guestsInMeetings} onChange={(guestsInMeetings) => void change({ guestsInMeetings })} />
        <SettingsToggle id="rule-waiting" title="Always use a waiting room" description="People who weren't invited wait, also where a host has switched it off." checked={rules.requireWaitingRoom} onChange={(requireWaitingRoom) => void change({ requireWaitingRoom })} />
        <SettingsToggle id="rule-recording" title="Hosts may record" checked={rules.allowRecording} onChange={(allowRecording) => void change({ allowRecording })} />
        <SettingsToggle id="rule-transcripts" title="Hosts may keep a transcript" description="Captions come from it, so they stop as well." checked={rules.allowTranscription} onChange={(allowTranscription) => void change({ allowTranscription })} />
      </SettingsSection>
      <SettingsSection id="ai-rules" title="AI">
        <SettingsToggle id="rule-ai-all" title="Allow AI" description="Off: no AI answers, summaries or drafts for anybody working here, and meetings of the organization stay out of the Copilot. Members can't switch it back on." checked={rules.aiEnabled} onChange={(aiEnabled) => void change({ aiEnabled })} />
      </SettingsSection>
      <SettingsSection id="sharing-rules" title="People">
        <SettingsToggle id="rule-sharing" title="Sharing contacts" description="Members may share contacts with everybody here. Off: shared ones disappear from view but aren't deleted." checked={rules.contactSharing} onChange={(contactSharing) => void change({ contactSharing })} />
        <form noValidate onSubmit={(event) => void saveDomains(event)}>
          <SettingsRow id="rule-domains" title="Invite only these domains" htmlFor="rule-domains-input" description={wrong ? <span role="alert" className="text-danger-700">{wrong}</span> : "For example example.com, example.org. Empty: any address."}>
            <Input id="rule-domains-input" autoCapitalize="none" spellCheck={false} placeholder="example.com" value={domains} onChange={(event) => setDomains(event.target.value)} className="w-full max-sm:h-11 sm:w-56" />
            <Button type="submit" variant="outline" disabled={domains === rules.inviteDomains.join(", ")}>Save</Button>
          </SettingsRow>
        </form>
      </SettingsSection>
      {org.personal ? null : <SettingsSection id="chat-rules" title="Communicate"><div className="max-w-xl py-4"><CommunicateRules /></div></SettingsSection>}
      <SettingsSection id="booking-rules" title="Booking"><SettingsLink title="Booking for the organization" description="Its page, who may publish for it, and its limits." href="/calendar/scheduling?tab=organization" /></SettingsSection>
      <SettingsSection title="Not available"><p className="py-4 text-body leading-6 text-muted-foreground">Two-step verification can&apos;t be required of everybody yet. Each person switches it on under Security. Single sign-on isn&apos;t supported either.</p></SettingsSection>
    </SettingsPage>
  );
}

/* ─── Activity ──────────────────────────────────────────────────────────── */

export interface ActivityRow {
  id: string;
  what: string;
  who: string;
  refused: boolean;
  at: string;
}
export function ActivitySettings({ org, rows }: { org: OrgSummary; rows: ActivityRow[] }) {
  return (
    <SettingsPage title="Activity" description={`Changes to members, teams, details and rules of ${org.name}. Only owners and admins see this.`}>
      <SettingsSection id="activity" title="Latest">
        {rows.length === 0 ? <p className="py-6 text-body text-muted-foreground">Nothing has been changed yet.</p> : (
          <ul className="divide-y">{rows.map((row) => <li key={row.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 py-2.5"><p className="min-w-0 text-body"><span className="font-medium">{row.who}</span> <span className="text-muted-foreground">{row.what}</span>{row.refused ? <Badge variant="warning" className="ml-2">Refused</Badge> : null}</p><p className="text-[13px] text-muted-foreground"><LocalTime iso={row.at} options={{ day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }} /></p></li>)}</ul>
        )}
      </SettingsSection>
    </SettingsPage>
  );
}
