"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Archive, ArchiveRestore, CalendarPlus, LayoutGrid, List, Mail, MoreHorizontal, Search, SlidersHorizontal, Star, Users, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/components/ui/toast";
import type { DirectoryCard, DirectoryOptions, DirectoryPage } from "@/lib/server/people/directory";
import type { PersonHit } from "@/lib/server/people/search";
import { useLocalState } from "@/lib/use-local-state";
import { cn } from "@/lib/utils";
import { Pager } from "./pager";
import { PersonFace } from "./person-identity";
import { PersonTrigger } from "./person-popover";
import { contactOp, Day, linkClass, PersonMark, Section, TagChip } from "./shared";
import { useFilters, useSearchText } from "./use-filters";

const ALL = "all";
const SORTS = [["recent", "Last contact"], ["name", "Name"], ["added", "Date added"]] as const;

export const composeHref = (email: string) => `/inbox?compose=1&to=${encodeURIComponent(email)}`;
export const scheduleHref = (person: { name: string; emailAddress: string }) => `/calendar?new=1&with=${encodeURIComponent(person.emailAddress)}&title=${encodeURIComponent(`Meeting with ${person.name}`)}`;

export function PeopleDirectory({ result, options, others = [] }: { result: DirectoryPage; options: DirectoryOptions; others?: PersonHit[] }) {
  const { params, pending, set } = useFilters();
  const applied = params.get("q") ?? "";
  const [text, setText] = useSearchText(set, applied);
  const [view, setView] = useLocalState<"cards" | "list">("meetingos:people-view", "list");
  const [showFilters, setShowFilters] = React.useState(false);
  const archived = params.get("archived") === "1";
  const starred = params.get("starred") === "1";
  const active = ["org", "tag", "starred", "archived"].filter((key) => params.get(key)).length;
  const clear = () => {
    setText("");
    set({ q: null, org: null, tag: null, starred: null, archived: null });
  };
  const pick = (key: "org" | "tag", label: string, all: string, items: { id: string; name: string }[]) => (
    <Select value={params.get(key) ?? ALL} onValueChange={(value) => set({ [key]: value === ALL ? null : value })}>
      <SelectTrigger aria-label={label} className="w-full sm:w-44"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{all}</SelectItem>
        {items.map((item) => <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>)}
      </SelectContent>
    </Select>
  );
  const toggle = (key: "starred" | "archived", on: boolean, icon: React.ReactNode, label: string) => (
    <Button variant={on ? "secondary" : "ghost"} size="md" aria-pressed={on} onClick={() => set({ [key]: on ? null : "1" })}>{icon} {label}</Button>
  );

  return (
    <div>
      <div className="flex flex-col gap-2 lg:flex-row lg:items-center">
        <div className="flex gap-2 lg:w-80">
          <Input type="search" aria-label="Search people" placeholder="Name, @username, email, title, team" leadingIcon={<Search />} value={text} onChange={(event) => setText(event.target.value)} />
          <Button variant="outline" size="md" className="sm:hidden" aria-expanded={showFilters} onClick={() => setShowFilters((value) => !value)}>
            <SlidersHorizontal aria-hidden="true" /> Filters{active ? ` (${active})` : ""}
          </Button>
        </div>
        <div className={cn("flex-wrap items-center gap-2 sm:flex lg:flex-1", showFilters ? "flex" : "hidden")}>
          {pick("org", "Organization", "All organizations", options.organizations)}
          {pick("tag", "Tag", "All tags", options.tags.map((tag) => ({ id: tag.id, name: tag.label })))}
          {toggle("starred", starred, <Star aria-hidden="true" className={cn(starred && "fill-warning-500 text-warning-500")} />, "Favorites")}
          {toggle("archived", archived, <Archive aria-hidden="true" />, "Archived")}
          {active || applied ? <Button variant="ghost" size="md" onClick={clear}><X aria-hidden="true" /> Clear</Button> : null}
          <div className="flex items-center gap-2 lg:ml-auto">
            <Select value={params.get("sort") ?? "recent"} onValueChange={(value) => set({ sort: value === "recent" ? null : value })}>
              <SelectTrigger aria-label="Sort by" className="w-36"><SelectValue /></SelectTrigger>
              <SelectContent>{SORTS.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent>
            </Select>
            <Button variant="ghost" size="icon" aria-label={view === "list" ? "Show as cards" : "Show as list"} title={view === "list" ? "Show as cards" : "Show as list"} onClick={() => setView(view === "list" ? "cards" : "list")}>
              {view === "list" ? <LayoutGrid aria-hidden="true" /> : <List aria-hidden="true" />}
            </Button>
          </div>
        </div>
      </div>

      <p role="status" className="mt-4 text-caption text-muted-foreground">{pending ? "Searching…" : `${result.total.toLocaleString()} ${result.total === 1 ? "person" : "people"}${applied ? ` for “${applied}”` : ""}`}</p>

      <div className={cn("mt-2 transition-opacity", pending && "opacity-60")} aria-busy={pending}>
        {result.contacts.length === 0 && others.length > 0 ? null : result.contacts.length === 0 ? (
          <EmptyState
            icon={Users}
            title={applied || active ? (archived && !applied && active === 1 ? "Nobody is archived" : "No matches") : "No people yet"}
            description={applied || active ? (archived && !applied && active === 1 ? "People you archive are kept here, with their history." : "Check the spelling, or remove a filter.") : "People you exchange mail with or invite to meetings appear here."}
            actions={applied || active ? <Button size="sm" variant="outline" onClick={clear}>Clear search and filters</Button> : undefined}
          />
        ) : view === "cards" ? (
          <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{result.contacts.map((person) => <Card key={person.id} person={person} />)}</ul>
        ) : (
          <>
            <div aria-hidden="true" className="hidden grid-cols-[minmax(0,1.5fr)_minmax(0,1.3fr)_8rem_11rem_4.5rem] gap-5 border-b px-2 pb-2 text-caption text-muted-foreground lg:grid">
              <span>Name</span><span>Role</span><span>Last contact</span><span>Next meeting</span><span />
            </div>
            <ul className="divide-y">{result.contacts.map((person) => <Row key={person.id} person={person} />)}</ul>
          </>
        )}
        {others.length > 0 ? <Others people={others} className={result.contacts.length ? "mt-9" : "mt-4"} /> : null}
        <Pager page={result.page} pageSize={result.pageSize} total={result.total} disabled={pending} onPage={(page) => set({ page: page === 1 ? null : String(page) })} />
      </div>
    </div>
  );
}

const KIND: Record<PersonHit["kind"], string> = { contact: "Contact", colleague: "Colleague", connection: "Connected", guest: "In a conversation with you", shared: "Shared contact", found: "On MeetingOS" };

/** People who match but are not in the viewer's own list. */
function Others({ people, className }: { people: PersonHit[]; className: string }) {
  return (
    <Section title="Not in your people yet" className={className}>
      <ul className="divide-y">
        {people.map((person) => (
          <li key={person.ref} className="flex items-center gap-4 px-2 py-2.5">
            <PersonTrigger person={person.ref} name={person.name} className="group flex min-w-0 flex-1 items-center gap-3">
              <PersonFace name={person.name} photo={person.photo} avatarToken={person.avatarToken} userId={person.userId} size="md" />
              <span className="min-w-0">
                <span className="block truncate text-body font-medium text-foreground underline-offset-4 group-hover:underline">{person.name}</span>
                <span className="block truncate text-caption text-muted-foreground">{[person.handle ? `@${person.handle}` : null, person.title, person.organization].filter(Boolean).join(", ") || person.email}</span>
              </span>
            </PersonTrigger>
            <span className="shrink-0 text-[13px] text-muted-foreground">{KIND[person.kind]}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function usePerson(person: DirectoryCard) {
  const router = useRouter();
  const { toast } = useToast();
  const [starred, setStarred] = React.useState({ from: person.isStarred, value: person.isStarred });
  // Newer data from the server replaces what was assumed here.
  if (starred.from !== person.isStarred) setStarred({ from: person.isStarred, value: person.isStarred });

  async function run(body: Record<string, unknown>, title: string | null, undo?: Record<string, unknown>) {
    const result = await contactOp(person.id, body);
    if (result.ok && title) toast({ title, variant: "success", ...(undo ? { action: { label: "Undo", onClick: () => void run(undo, null) } } : {}) });
    if (!result.ok) toast({ title: "That didn't work", description: result.message, variant: "danger" });
    router.refresh();
    return result.ok;
  }
  return {
    starred: starred.value,
    star: async () => {
      const value = !starred.value;
      setStarred({ from: person.isStarred, value });
      if (!(await run({ op: "star", value }, null))) setStarred({ from: person.isStarred, value: !value });
    },
    archive: () => void run({ op: "archive", value: !person.archived }, `${person.name} ${person.archived ? "restored" : "archived"}`, { op: "archive", value: person.archived }),
  };
}

function PersonActions({ person }: { person: DirectoryCard }) {
  const router = useRouter();
  const { starred, star, archive } = usePerson(person);
  return (
    <span className="flex shrink-0 items-center justify-end gap-0.5">
      <Button size="icon-xs" variant="ghost" aria-pressed={starred} aria-label={`${starred ? "Remove" : "Add"} ${person.name} ${starred ? "from" : "to"} favorites`} onClick={() => void star()}>
        <Star aria-hidden="true" className={cn(starred && "fill-warning-500 text-warning-500")} />
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button size="icon-xs" variant="ghost" aria-label={`Actions for ${person.name}`}><MoreHorizontal aria-hidden="true" /></Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onSelect={() => router.push(composeHref(person.emailAddress))}><Mail aria-hidden="true" /> Send message</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => router.push(scheduleHref(person))}><CalendarPlus aria-hidden="true" /> Schedule meeting</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={archive}>{person.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />} {person.archived ? "Restore" : "Archive"}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  );
}

const Tags = ({ person, max }: { person: DirectoryCard; max: number }) =>
  person.tags.length === 0 ? null : (
    <span className="flex min-w-0 flex-wrap gap-1">
      {person.tags.slice(0, max).map((tag) => <TagChip key={tag.id} label={tag.label} colorToken={tag.colorToken} />)}
      {person.tags.length > max ? <span className="text-2xs leading-5 text-muted-foreground">+{person.tags.length - max}</span> : null}
    </span>
  );

/** The whole row opens the profile; the controls sit above that link. */
const cover = "after:absolute after:inset-0 after:rounded-lg";

function Row({ person }: { person: DirectoryCard }) {
  return (
    <li className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-5 gap-y-1 px-2 py-2.5 transition-colors hover:bg-surface lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1.3fr)_8rem_11rem_4.5rem]">
      <span className="flex min-w-0 items-center gap-3">
        <PersonMark name={person.name} token={person.avatarToken} />
        <span className="min-w-0">
          <Link href={`/people/${person.id}`} className={cn("block truncate text-body", linkClass, cover)}>{person.name}</Link>
          <span className="block truncate text-caption text-muted-foreground">
            <span className="lg:hidden">{person.organization ?? person.emailAddress}</span>
            <span className="hidden lg:inline">{person.emailAddress}</span>
          </span>
        </span>
      </span>
      <span className="hidden min-w-0 lg:block">
        <span className="block truncate text-[13px] text-foreground">{[person.title, person.organization].filter(Boolean).join(", ")}</span>
        <Tags person={person} max={2} />
      </span>
      <span className="hidden text-[13px] text-muted-foreground lg:block">{person.lastInteractionAt ? <Day iso={person.lastInteractionAt} /> : "None yet"}</span>
      <span className="hidden min-w-0 text-[13px] text-muted-foreground lg:block">
        {person.nextMeeting ? <Link href={person.nextMeeting.href} title={person.nextMeeting.title} className={cn("relative z-10 block truncate", linkClass)}><Day iso={person.nextMeeting.startUtc} time /></Link> : null}
      </span>
      <span className="relative z-10"><PersonActions person={person} /></span>
    </li>
  );
}

function Card({ person }: { person: DirectoryCard }) {
  return (
    <li className="relative flex min-w-0 flex-col gap-3 rounded-xl border bg-background p-4 transition-colors hover:border-border-strong">
      <div className="flex items-start gap-3">
        <PersonMark name={person.name} token={person.avatarToken} size="lg" />
        <div className="min-w-0 flex-1">
          <Link href={`/people/${person.id}`} className={cn("block truncate text-body", linkClass, cover, "after:rounded-xl")}>{person.name}</Link>
          <p className="truncate text-[13px] text-muted-foreground">{[person.title, person.organization].filter(Boolean).join(", ") || "No role recorded"}</p>
        </div>
        <span className="relative z-10 -mr-1.5 -mt-1"><PersonActions person={person} /></span>
      </div>
      <div className="min-w-0 space-y-0.5 text-[13px] text-muted-foreground">
        <p className="truncate">{person.emailAddress}</p>
        {person.phone ? <p className="truncate">{person.phone}</p> : null}
      </div>
      <Tags person={person} max={3} />
      <dl className="mt-auto grid grid-cols-2 gap-3 border-t pt-3 text-caption">
        <div className="min-w-0"><dt className="text-muted-foreground">Last contact</dt><dd className="truncate text-foreground">{person.lastInteractionAt ? <Day iso={person.lastInteractionAt} /> : "None yet"}</dd></div>
        <div className="min-w-0"><dt className="text-muted-foreground">Next meeting</dt><dd className="truncate text-foreground">{person.nextMeeting ? <Day iso={person.nextMeeting.startUtc} /> : "None planned"}</dd></div>
      </dl>
    </li>
  );
}
