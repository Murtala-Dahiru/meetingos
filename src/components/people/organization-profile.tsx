"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, ChevronLeft, Globe, Mail, MapPin, MoreHorizontal, Pencil, Phone, Trash2 } from "lucide-react";
import { AppBreadcrumbs } from "@/components/app/app-breadcrumbs";
import { PageContainer } from "@/components/app/page-header";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { OrganizationActivity, OrganizationProfile } from "@/lib/server/people/organizations";
import { cn } from "@/lib/utils";
import { FollowUpRow } from "./follow-ups";
import { OrganizationFormDialog } from "./organization-form-dialog";
import { Loaded } from "./profile-sections";
import { Day, linkClass, OrgMark, PersonMark, Quiet, Section, send, TagChip, TextLink, useSection } from "./shared";

const year = (iso: string) => new Date(iso).toLocaleDateString([], { month: "short", year: "numeric", timeZone: "UTC" });

export function OrganizationProfileView({ profile }: { profile: OrganizationProfile }) {
  const router = useRouter();
  const { toast } = useToast();
  const { organization, people } = profile;
  const [dialog, setDialog] = React.useState<"edit" | "delete" | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [showAll, setShowAll] = React.useState(false);
  const url = `/api/people/organizations/${organization.id}`;
  const activity = useSection<OrganizationActivity>(url);
  const current = people.filter((person) => person.current);
  const former = people.filter((person) => !person.current);

  async function archive(value: boolean) {
    const result = await send(url, { method: "PATCH", body: { archived: value } });
    toast(result.ok ? { title: value ? "Archived" : "Restored", variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    router.refresh();
  }
  async function remove() {
    setBusy(true);
    const result = await send(url, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) return toast({ title: "Couldn't delete", description: result.message, variant: "danger" });
    toast({ title: `${organization.name} deleted`, variant: "success" });
    router.push("/people?tab=organizations");
  }
  const contact = [
    organization.website ? <a key="web" href={organization.website} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-center gap-1.5 hover:text-foreground"><Globe className="size-3.5 shrink-0" aria-hidden="true" /><span className="break-all">{organization.website.replace(/^https?:\/\//, "")}</span></a> : null,
    organization.email ? <a key="mail" href={`/inbox?compose=1&to=${encodeURIComponent(organization.email)}`} className="inline-flex min-w-0 items-center gap-1.5 hover:text-foreground"><Mail className="size-3.5 shrink-0" aria-hidden="true" /><span className="break-all">{organization.email}</span></a> : null,
    organization.phone ? <span key="phone" className="inline-flex items-center gap-1.5"><Phone className="size-3.5" aria-hidden="true" />{organization.phone}</span> : null,
    organization.location ? <span key="place" className="inline-flex items-center gap-1.5"><MapPin className="size-3.5" aria-hidden="true" />{organization.location}</span> : null,
  ].filter(Boolean);
  const list = (items: typeof people) => (
    <ul className="divide-y">
      {items.map((person) => (
        <li key={person.id} className="relative flex items-center gap-3 py-2.5 transition-colors hover:bg-surface sm:px-2">
          <PersonMark name={person.name} token={person.avatarToken} size="sm" />
          <div className="min-w-0 flex-1">
            <Link href={`/people/${person.id}`} className={cn("block truncate text-body after:absolute after:inset-0", linkClass)}>{person.name}</Link>
            <p className="truncate text-caption text-muted-foreground">{[person.role, person.current ? null : person.endDate ? `until ${year(person.endDate)}` : null].filter(Boolean).join(", ") || person.emailAddress}</p>
          </div>
          {person.lastInteractionAt ? <Day iso={person.lastInteractionAt} className="shrink-0 text-caption text-muted-foreground" /> : null}
        </li>
      ))}
    </ul>
  );

  return (
    <PageContainer>
      <div className="hidden sm:block"><AppBreadcrumbs /></div>
      <Link href="/people?tab=organizations" className={cn("inline-flex items-center gap-1 text-[13px] sm:hidden", linkClass)}><ChevronLeft className="size-4" aria-hidden="true" /> Organizations</Link>
      <header className="mt-3 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <OrgMark name={organization.name} token={organization.logoToken} size="xl" />
          <div className="min-w-0">
            <h1 className="break-words text-title-2 font-semibold text-foreground">{organization.name}</h1>
            {organization.industry ? <p className="mt-0.5 text-body text-muted-foreground">{organization.industry}</p> : null}
            {contact.length > 0 ? <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted-foreground">{contact}</div> : null}
            {organization.tags.length > 0 ? <div className="mt-2.5 flex flex-wrap gap-1.5">{organization.tags.map((tag) => <TagChip key={tag.id} label={tag.label} colorToken={tag.colorToken} />)}</div> : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setDialog("edit")}><Pencil aria-hidden="true" /> Edit</Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon-sm" variant="outline" aria-label="More actions"><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onSelect={() => void archive(!organization.archived)}>{organization.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />} {organization.archived ? "Restore" : "Archive"}</DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => setDialog("delete")}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>
      {organization.archived ? <p className="mt-4 rounded-lg border bg-surface px-4 py-2.5 text-[13px] text-muted-foreground">This organization is archived. Its people are not.</p> : null}
      {organization.description ? <p className="mt-5 max-w-[70ch] whitespace-pre-line break-words text-body leading-6 text-foreground">{organization.description}</p> : null}

      <div className="mt-8 grid gap-x-12 gap-y-9 lg:grid-cols-2">
        <div className="min-w-0 space-y-9">
          <Section title="People" action={<span className="text-caption tabular-nums text-muted-foreground">{current.length}</span>}>
            {current.length === 0 ? <Quiet>Nobody works here at the moment. Add this organization as a role on someone&rsquo;s profile.</Quiet> : list(showAll ? current : current.slice(0, 12))}
            {current.length > 12 && !showAll ? <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShowAll(true)}>Show all {current.length}</Button> : null}
          </Section>
          {former.length > 0 ? <Section title="Worked here before">{list(former)}</Section> : null}
          <OrganizationNotes url={url} notes={organization.notes} />
        </div>
        <div className="min-w-0">
          <Loaded section={activity}>
            {(data) => (
              <div className="space-y-9">
                <Section title="Meetings">
                  {data.upcoming.length + data.past.length === 0 ? <Quiet>No meetings with people who work here.</Quiet> : (
                    <ul className="divide-y">
                      {[...data.upcoming.map((item) => ({ key: item.key, title: item.title, at: item.startUtc, href: item.href, next: true })), ...data.past.map((item) => ({ key: item.key, title: item.title, at: item.startUtc, href: item.href, next: false }))].map((item) => (
                        <li key={item.key + item.at} className="flex items-baseline justify-between gap-4 py-2.5"><Link href={item.href} className={cn("min-w-0 truncate text-body", linkClass)}>{item.title}</Link><Day iso={item.at} time={item.next} className={cn("shrink-0 text-caption", item.next ? "text-foreground" : "text-muted-foreground")} /></li>
                      ))}
                    </ul>
                  )}
                </Section>
                <Section title="Open commitments">
                  {data.actions.length + data.followUps.length === 0 ? <Quiet>Nothing open.</Quiet> : (
                    <ul className="divide-y">
                      {data.actions.map((item) => (
                        <li key={item.id} className="py-3">
                          <Link href={`/meetings/${item.meetingId}?tab=actions`} className={cn("text-body", linkClass)}>{item.title}</Link>
                          <p className="mt-0.5 flex flex-wrap gap-x-2.5 text-caption text-muted-foreground"><span>{item.ownerName}</span>{item.dueAt ? <span className={cn(item.overdue && "font-medium text-danger-700")}>{item.overdue ? "Overdue, " : "Due "}<Day iso={item.dueAt} /></span> : null}<span className="max-w-60 truncate">{item.meetingTitle}</span></p>
                        </li>
                      ))}
                      {data.followUps.map((item) => <FollowUpRow key={item.id} item={item} onChanged={activity.reload} />)}
                    </ul>
                  )}
                </Section>
                <Section title="Conversations">
                  {data.threads.length === 0 ? <Quiet>No mail with people who work here.</Quiet> : <ul className="divide-y">{data.threads.map((thread) => <li key={thread.id} className="flex items-baseline justify-between gap-4 py-2.5"><div className="min-w-0"><TextLink href={`/inbox?c=${thread.id}`} className="block truncate text-body">{thread.subject || "(no subject)"}</TextLink><p className="truncate text-caption text-muted-foreground">{thread.senderName}</p></div><Day iso={thread.lastMessageAt} className="shrink-0 text-caption text-muted-foreground" /></li>)}</ul>}
                </Section>
              </div>
            )}
          </Loaded>
        </div>
      </div>

      {dialog === "edit" ? <OrganizationFormDialog organization={organization} onClose={() => setDialog(null)} onSaved={() => router.refresh()} /> : null}
      <ConfirmDialog
        open={dialog === "delete"}
        onOpenChange={(open) => (open ? undefined : setDialog(null))}
        title={`Delete ${organization.name}?`}
        description={`The organization, its notes and the roles in it are deleted and can't be brought back. ${people.length === 0 ? "" : "The people stay."}`}
        confirmLabel="Delete for good"
        tone="danger"
        loading={busy}
        onConfirm={() => void remove()}
      />
    </PageContainer>
  );
}

function OrganizationNotes({ url, notes }: { url: string; notes: string }) {
  const router = useRouter();
  const [text, setText] = React.useState(notes);
  const [editing, setEditing] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function save() {
    setSaving(true);
    const result = await send(url, { method: "PATCH", body: { notes: text } });
    setSaving(false);
    setError(result.ok ? null : result.message);
    if (!result.ok) return;
    setEditing(false);
    router.refresh();
  }
  return (
    <Section title="Notes" action={editing ? null : <Button size="xs" variant="ghost" onClick={() => { setText(notes); setEditing(true); }}><Pencil aria-hidden="true" /> {notes ? "Edit" : "Add"}</Button>}>
      {editing ? (
        <div className="space-y-2 pt-3">
          <Textarea autoFocus aria-label="Notes" rows={5} maxLength={8000} value={text} onChange={(event) => setText(event.target.value)} />
          {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
          <div className="flex justify-end gap-2"><Button size="sm" variant="ghost" onClick={() => setEditing(false)}>Cancel</Button><Button size="sm" loading={saving} onClick={() => void save()}>Save</Button></div>
        </div>
      ) : notes ? <p className="whitespace-pre-line break-words py-3 text-body leading-6 text-foreground">{notes}</p> : <Quiet>Only you see what you write here.</Quiet>}
    </Section>
  );
}
