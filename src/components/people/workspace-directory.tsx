"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { MoreHorizontal, Pencil, Plus, Search, Share2, Trash2, Users } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { CheckboxLabel } from "@/components/ui/checkbox";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import type { listSharedContacts } from "@/lib/server/people/shares";
import type { OrgDirectory, OrgPerson } from "@/lib/server/people/teams";
import { cn } from "@/lib/utils";
import { FormDialog } from "./form-dialog";
import { Pager } from "./pager";
import { PersonFace } from "./person-identity";
import { PersonTrigger } from "./person-popover";
import { refreshPeople } from "./person-store";
import { linkClass, PersonMark, send } from "./shared";
import { useFilters, useSearchText } from "./use-filters";

const ALL = "all";
const ROLE = { owner: "Owner", admin: "Admin", member: "Member" } as const;
type View = "people" | "teams" | "contacts";
type Team = OrgDirectory["teams"][number];

export function WorkspaceDirectory({ directory, shared, view, me }: { directory: OrgDirectory; shared: Awaited<ReturnType<typeof listSharedContacts>> | null; view: View; me: string }) {
  const { organization, teams } = directory;
  const base = `/people/workspace/${organization.id}`;
  const [editing, setEditing] = React.useState<Team | "new" | null>(null);
  const tabs: [View, string, number][] = [["people", "People", 0], ["teams", "Teams", teams.length], ["contacts", "Shared contacts", directory.sharedContacts]];
  return (
    <PageContainer>
      <PageHeader
        title={organization.name}
        actions={organization.canManage ? (
          <>
            {view === "teams" ? <Button size="sm" variant="outline" onClick={() => setEditing("new")}><Plus aria-hidden="true" /> New team</Button> : null}
            <Link href="/settings/members" className={cn(buttonVariants({ size: "sm", variant: "outline" }))}>Manage members</Link>
          </>
        ) : undefined}
      />
      <nav aria-label={`${organization.name} sections`} className="-mx-4 mt-3 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <ul className="flex min-w-max gap-5 border-b">
          {tabs.map(([id, label, count]) => (
            <li key={id}>
              <Link href={id === "people" ? base : `${base}?view=${id}`} aria-current={id === view ? "page" : undefined} className={cn("relative -mb-px block whitespace-nowrap pb-2.5 pt-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60", id === view ? "text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-foreground" : "text-muted-foreground hover:text-foreground")}>
                {label}{count ? <span className="ml-1.5 text-caption tabular-nums text-muted-foreground">{count}</span> : null}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="mt-5">
        {view === "people" ? <Members directory={directory} me={me} /> : view === "teams" ? <Teams directory={directory} onEdit={setEditing} /> : <SharedContacts shared={shared!} />}
      </div>
      {editing ? <TeamDialog organizationId={organization.id} team={editing === "new" ? null : editing} onClose={() => setEditing(null)} /> : null}
    </PageContainer>
  );
}

function SearchBox({ label, children }: { label: string; children?: React.ReactNode }) {
  const { params, set } = useFilters();
  const [text, setText] = useSearchText(set, params.get("q") ?? "");
  return (
    <div className="flex flex-wrap gap-2">
      <div className="w-full sm:w-80"><Input type="search" aria-label={label} placeholder={label} leadingIcon={<Search />} value={text} onChange={(event) => setText(event.target.value)} /></div>
      {children}
    </div>
  );
}

function Members({ directory, me }: { directory: OrgDirectory; me: string }) {
  const { params, pending, set } = useFilters();
  const [editing, setEditing] = React.useState<{ person: OrgPerson; what: "title" | "teams" } | null>(null);
  const { organization, people, teams } = directory;
  const filtered = Boolean(params.get("q") || params.get("team") || params.get("role"));
  return (
    <>
      <SearchBox label="Search by name, title, username or team">
        {teams.length > 0 ? (
          <Select value={params.get("team") ?? ALL} onValueChange={(value) => set({ team: value === ALL ? null : value })}>
            <SelectTrigger aria-label="Team" className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All teams</SelectItem>{teams.map((team) => <SelectItem key={team.id} value={team.id}>{team.name}</SelectItem>)}</SelectContent>
          </Select>
        ) : null}
        <Select value={params.get("role") ?? ALL} onValueChange={(value) => set({ role: value === ALL ? null : value })}>
          <SelectTrigger aria-label="Role" className="w-36"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={ALL}>All roles</SelectItem>{Object.entries(ROLE).map(([id, label]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent>
        </Select>
      </SearchBox>
      <p role="status" className="mt-4 text-caption text-muted-foreground">{pending ? "Searching…" : `${directory.total.toLocaleString()} ${directory.total === 1 ? "person" : "people"}`}</p>
      <div className={cn("mt-2 transition-opacity", pending && "opacity-60")} aria-busy={pending}>
        {people.length === 0 ? <EmptyState icon={Users} title="No matches" description="Check the spelling, or remove a filter." actions={filtered ? <Button size="sm" variant="outline" onClick={() => set({ q: null, team: null, role: null })}>Clear search and filters</Button> : undefined} /> : (
          <ul className="divide-y border-t">
            {people.map((person) => {
              const self = person.userId === me;
              return (
                <li key={person.userId} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 px-2 py-2.5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_5rem_2rem]">
                  <PersonTrigger person={`u_${person.userId}`} name={person.name} className="group flex min-w-0 items-center gap-3 justify-self-start">
                    <PersonFace name={person.name} photo={person.photo} userId={person.userId} size="md" />
                    <span className="min-w-0">
                      <span className="block truncate text-body font-medium text-foreground underline-offset-4 group-hover:underline">{person.name}{self ? <span className="font-normal text-muted-foreground"> (you)</span> : null}</span>
                      <span className="block truncate text-caption text-muted-foreground"><span className="lg:hidden">{person.title ?? `@${person.handle}`}</span><span className="hidden lg:inline">@{person.handle}</span></span>
                    </span>
                  </PersonTrigger>
                  <span className="hidden truncate text-[13px] text-foreground lg:block">{person.title}</span>
                  <span className="hidden truncate text-[13px] text-muted-foreground lg:block">{person.teams.map((team) => (team.isLead ? `${team.name} (lead)` : team.name)).join(", ")}</span>
                  <span className="hidden text-[13px] text-muted-foreground lg:block">{ROLE[person.role]}</span>
                  {self || organization.canManage ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" aria-label={`Actions for ${person.name}`}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-48">
                        <DropdownMenuItem onSelect={() => setEditing({ person, what: "title" })}><Pencil aria-hidden="true" /> Change job title</DropdownMenuItem>
                        {organization.canManage && teams.length > 0 ? <DropdownMenuItem onSelect={() => setEditing({ person, what: "teams" })}><Users aria-hidden="true" /> Teams</DropdownMenuItem> : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : <span />}
                </li>
              );
            })}
          </ul>
        )}
        <Pager page={directory.page} pageSize={directory.pageSize} total={directory.total} disabled={pending} onPage={(page) => set({ page: page === 1 ? null : String(page) })} />
      </div>
      {editing?.what === "title" ? <TitleDialog organizationId={organization.id} person={editing.person} onClose={() => setEditing(null)} /> : null}
      {editing?.what === "teams" ? <SeatsDialog organizationId={organization.id} person={editing.person} teams={teams} onClose={() => setEditing(null)} /> : null}
    </>
  );
}

function useWrite(organizationId: string) {
  const router = useRouter();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  async function write(body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setError(null);
    const result = await send(`/api/people/workspace/${organizationId}`, { body });
    setBusy(false);
    if (!result.ok) setError(result.message);
    else {
      refreshPeople();
      router.refresh();
    }
    return result.ok;
  }
  return { busy, error, write };
}
const Problem = ({ text }: { text: string | null }) => (text ? <p role="alert" className="text-[13px] text-danger-700">{text}</p> : null);

function TitleDialog({ organizationId, person, onClose }: { organizationId: string; person: OrgPerson; onClose: () => void }) {
  const [title, setTitle] = React.useState(person.title ?? "");
  const { busy, error, write } = useWrite(organizationId);
  return (
    <FormDialog title={`Job title of ${person.name}`} values={title} className="max-w-md" onClose={onClose}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void write({ action: "title", userId: person.userId, title }).then((ok) => ok && onClose()); }}>
        <Field label="Job title" htmlFor="member-title" description="Colleagues see it on the profile and in search."><Input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
        <Problem text={error} />
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></DialogFooter>
      </form>
    </FormDialog>
  );
}

function SeatsDialog({ organizationId, person, teams, onClose }: { organizationId: string; person: OrgPerson; teams: Team[]; onClose: () => void }) {
  const [seats, setSeats] = React.useState(() => new Map(person.teams.map((team) => [team.id, team.isLead])));
  const { busy, error, write } = useWrite(organizationId);
  async function change(teamId: string, member: boolean, isLead: boolean) {
    if (!(await write({ action: "seat", teamId, userId: person.userId, member, isLead }))) return;
    const next = new Map(seats);
    if (member) next.set(teamId, isLead);
    else next.delete(teamId);
    setSeats(next);
  }
  return (
    <FormDialog title={`Teams of ${person.name}`} values={null} className="max-w-md" onClose={onClose}>
      <ul className="max-h-80 divide-y overflow-y-auto">
        {teams.map((team) => (
          <li key={team.id} className="flex items-center justify-between gap-4 py-2.5">
            <CheckboxLabel id={`team-${team.id}`} label={team.name} checked={seats.has(team.id)} disabled={busy} onCheckedChange={(value) => void change(team.id, value === true, false)} />
            {seats.has(team.id) ? <CheckboxLabel id={`lead-${team.id}`} label="Lead" checked={seats.get(team.id) === true} disabled={busy} onCheckedChange={(value) => void change(team.id, true, value === true)} /> : null}
          </li>
        ))}
      </ul>
      <Problem text={error} />
      <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
    </FormDialog>
  );
}

function Teams({ directory, onEdit }: { directory: OrgDirectory; onEdit: (team: Team | "new") => void }) {
  const { toast } = useToast();
  const [deleting, setDeleting] = React.useState<Team | null>(null);
  const { busy, write, error } = useWrite(directory.organization.id);
  const { canManage, id } = directory.organization;
  if (directory.teams.length === 0) return <EmptyState icon={Users} title="No teams yet" description={canManage ? "Teams make it easy to find who works on what." : "An owner or admin can add teams."} actions={canManage ? <Button size="sm" variant="outline" onClick={() => onEdit("new")}>New team</Button> : undefined} />;
  return (
    <>
      <ul className="divide-y border-t">
        {directory.teams.map((team) => (
          <li key={team.id} className="relative flex items-center gap-4 px-2 py-3 transition-colors hover:bg-surface">
            <div className="min-w-0 flex-1">
              <Link href={`/people/workspace/${id}?team=${team.id}`} className={cn("text-body after:absolute after:inset-0", linkClass)}>{team.name}</Link>
              {team.description ? <p className="truncate text-[13px] text-muted-foreground">{team.description}</p> : null}
            </div>
            <span className="shrink-0 text-[13px] tabular-nums text-muted-foreground">{team.members} {team.members === 1 ? "person" : "people"}</span>
            {canManage ? (
              <span className="relative z-10">
                <DropdownMenu>
                  <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" aria-label={`Actions for ${team.name}`}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-40">
                    <DropdownMenuItem onSelect={() => onEdit(team)}><Pencil aria-hidden="true" /> Edit</DropdownMenuItem>
                    <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(team)}><Trash2 aria-hidden="true" /> Delete</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      <Problem text={error} />
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => (open ? undefined : setDeleting(null))}
        title={`Delete ${deleting?.name}?`}
        description="The team goes. Its people stay in the organization."
        confirmLabel="Delete team"
        tone="danger"
        loading={busy}
        onConfirm={() => void write({ action: "delete-team", teamId: deleting!.id }).then((ok) => { if (ok) toast({ title: `${deleting!.name} deleted`, variant: "success" }); setDeleting(null); })}
      />
    </>
  );
}

function TeamDialog({ organizationId, team, onClose }: { organizationId: string; team: Team | null; onClose: () => void }) {
  const [name, setName] = React.useState(team?.name ?? "");
  const [description, setDescription] = React.useState(team?.description ?? "");
  const { busy, error, write } = useWrite(organizationId);
  return (
    <FormDialog title={team ? "Edit team" : "New team"} values={[name, description]} className="max-w-md" onClose={onClose}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void write({ action: "save-team", ...(team ? { teamId: team.id } : {}), name, description }).then((ok) => ok && onClose()); }}>
        <Field label="Name" htmlFor="team-name" required><Input maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></Field>
        <Field label="What it does" htmlFor="team-description" optional><Textarea rows={2} maxLength={300} value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
        <Problem text={error} />
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy} disabled={!name.trim()}>Save</Button></DialogFooter>
      </form>
    </FormDialog>
  );
}

function SharedContacts({ shared }: { shared: Awaited<ReturnType<typeof listSharedContacts>> }) {
  const { params, pending, set } = useFilters();
  return (
    <>
      <SearchBox label="Search shared contacts" />
      <div className={cn("mt-4 transition-opacity", pending && "opacity-60")} aria-busy={pending}>
        {shared.contacts.length === 0 ? <EmptyState icon={Share2} title={params.get("q") ? "No matches" : "No shared contacts"} description={params.get("q") ? "Check the spelling, or search for something else." : "Members can share one of their contacts from its profile. Only the contact details are shared."} /> : (
          <ul className="divide-y border-t">
            {shared.contacts.map((item) => (
              <li key={item.ref} className="flex items-center gap-4 px-2 py-2.5">
                <PersonTrigger person={item.ref} name={item.name} className="group flex min-w-0 flex-1 items-center gap-3">
                  <PersonMark name={item.name} token={item.avatarToken} />
                  <span className="min-w-0">
                    <span className="block truncate text-body font-medium text-foreground underline-offset-4 group-hover:underline">{item.name}</span>
                    <span className="block truncate text-caption text-muted-foreground">{[item.title, item.organization].filter(Boolean).join(", ") || item.emailAddress}</span>
                  </span>
                </PersonTrigger>
                <span className="shrink-0 text-[13px] text-muted-foreground">{item.mine ? "Shared by you" : `Shared by ${item.sharedBy}`}</span>
              </li>
            ))}
          </ul>
        )}
        <Pager page={shared.page} pageSize={shared.pageSize} total={shared.total} disabled={pending} onPage={(page) => set({ page: page === 1 ? null : String(page) })} />
      </div>
    </>
  );
}
