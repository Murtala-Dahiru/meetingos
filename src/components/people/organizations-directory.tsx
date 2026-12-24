"use client";

import Link from "next/link";
import { Archive, Building2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import type { listOrganizations, OrganizationCard } from "@/lib/server/people/organizations";
import { cn } from "@/lib/utils";
import { Pager } from "./pager";
import { linkClass, OrgMark, PersonMark, TagChip } from "./shared";
import { useFilters, useSearchText } from "./use-filters";

export function OrganizationsDirectory({ result }: { result: Awaited<ReturnType<typeof listOrganizations>> }) {
  const { params, pending, set } = useFilters();
  const applied = params.get("q") ?? "";
  const archived = params.get("archived") === "1";
  const [text, setText] = useSearchText(set, applied);

  return (
    <div>
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1 sm:max-w-80"><Input type="search" aria-label="Search organizations" placeholder="Name, industry, location, tag" leadingIcon={<Search />} value={text} onChange={(event) => setText(event.target.value)} /></div>
        <Button variant={archived ? "secondary" : "ghost"} aria-pressed={archived} onClick={() => set({ archived: archived ? null : "1" })}><Archive aria-hidden="true" /> Archived</Button>
      </div>
      <p role="status" className="mt-4 text-caption text-muted-foreground">{pending ? "Searching…" : `${result.total.toLocaleString()} ${result.total === 1 ? "organization" : "organizations"}`}</p>
      <div className={cn("mt-2 transition-opacity", pending && "opacity-60")} aria-busy={pending}>
        {result.organizations.length === 0 ? (
          <EmptyState icon={Building2} title={applied ? "No matches" : archived ? "Nothing is archived" : "No organizations yet"} description={applied ? "Check the spelling, or search for something else." : archived ? "Organizations you archive are kept here." : "Add one here, or enter it on someone's profile."} />
        ) : (
          <ul className="divide-y border-t">{result.organizations.map((item) => <Row key={item.id} item={item} />)}</ul>
        )}
        <Pager page={result.page} pageSize={result.pageSize} total={result.total} disabled={pending} onPage={(page) => set({ page: page === 1 ? null : String(page) })} />
      </div>
    </div>
  );
}

function Row({ item }: { item: OrganizationCard }) {
  return (
    <li className="relative flex items-center gap-3 px-2 py-3 transition-colors hover:bg-surface">
      <OrgMark name={item.name} token={item.logoToken} />
      <div className="min-w-0 flex-1">
        <Link href={`/people/org/${item.id}`} className={cn("block truncate text-body after:absolute after:inset-0", linkClass)}>{item.name}</Link>
        <p className="truncate text-caption text-muted-foreground">{[item.industry, item.location].filter(Boolean).join(", ") || item.website?.replace(/^https?:\/\//, "")}</p>
      </div>
      <span className="hidden max-w-64 flex-wrap justify-end gap-1 md:flex">{item.tags.slice(0, 3).map((tag) => <TagChip key={tag.id} label={tag.label} colorToken={tag.colorToken} />)}</span>
      <span aria-hidden="true" className="hidden -space-x-0.5 sm:flex">{item.people.map((person) => <PersonMark key={person.id} name={person.name} token={person.avatarToken} size="xs" className="ring-2 ring-background" />)}</span>
      <span className="w-24 shrink-0 text-right text-[13px] tabular-nums text-muted-foreground">{item.current} {item.current === 1 ? "person" : "people"}{item.former ? <span className="block text-caption">{item.former} former</span> : null}</span>
    </li>
  );
}
