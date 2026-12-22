"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Archive,
  ArchiveRestore,
  CalendarClock,
  Copy,
  Mail,
  Phone,
  Search,
  Star,
  UserPlus,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { SegmentedControl } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { DirectoryCard } from "@/lib/server/people/directory";
import { ContactAvatar, TagChip, contactOp, relativeDay } from "./shared";
import { ContactFormDialog } from "./contact-form-dialog";

/**
 * All People — the premium directory: search, filters, sorting, card and list
 * views, favorites, archive, and contact creation. Search hits the server
 * API (indexed); filters compose.
 */

export interface DirectoryFilterOptions {
  organizations: { id: string; name: string }[];
  tags: { id: string; label: string; colorToken: string; count: number }[];
  duplicateCount?: number;
}

export function PeopleDirectory({
  initialContacts,
  filterOptions,
  initialQuery = "",
}: {
  initialContacts: DirectoryCard[];
  filterOptions: DirectoryFilterOptions;
  initialQuery?: string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [query, setQuery] = React.useState(initialQuery);
  const [debouncedQ, setDebouncedQ] = React.useState(initialQuery);
  const [orgId, setOrgId] = React.useState<string>("");
  const [tagId, setTagId] = React.useState<string>("");
  const [starredOnly, setStarredOnly] = React.useState(false);
  const [archivedOnly, setArchivedOnly] = React.useState(false);
  const [sort, setSort] = React.useState<"recent" | "name" | "added">("recent");
  const [view, setView] = React.useState<"cards" | "list">("cards");
  const [contacts, setContacts] = React.useState(initialContacts);
  const [loading, setLoading] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [duplicatesOpen, setDuplicatesOpen] = React.useState(false);
  const [duplicatesCount, setDuplicatesCount] = React.useState<number>(filterOptions.duplicateCount ?? 0);
  const firstLoad = React.useRef(true);

  React.useEffect(() => {
    const timer = setTimeout(() => setDebouncedQ(query.trim()), 250);
    return () => clearTimeout(timer);
  }, [query]);

  React.useEffect(() => {
    if (firstLoad.current && !debouncedQ && !orgId && !tagId && !starredOnly && !archivedOnly && sort === "recent") {
      firstLoad.current = false;
      return;
    }
    firstLoad.current = false;
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams();
    if (debouncedQ) params.set("q", debouncedQ);
    if (orgId) params.set("org", orgId);
    if (tagId) params.set("tag", tagId);
    if (starredOnly) params.set("starred", "1");
    if (archivedOnly) params.set("archived", "1");
    params.set("sort", sort);
    fetch(`/api/people?${params.toString()}`)
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data.ok) setContacts(data.contacts as DirectoryCard[]);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debouncedQ, orgId, tagId, starredOnly, archivedOnly, sort]);

  async function toggleStar(contact: DirectoryCard) {
    const result = await contactOp(contact.id, { op: "star", value: !contact.isStarred });
    if (result.ok) {
      setContacts((rows) => rows.map((c) => (c.id === contact.id ? { ...c, isStarred: !contact.isStarred } : c)));
      router.refresh();
    } else {
      toast({ title: "Couldn't update favorite", description: result.message, variant: "danger" });
    }
  }

  async function toggleArchive(contact: DirectoryCard) {
    const result = await contactOp(contact.id, { op: "archive", value: !contact.archived });
    if (result.ok) {
      toast({
        title: contact.archived ? "Contact restored" : "Contact archived",
        description: contact.archived ? undefined : "Find it any time under the Archived filter.",
        variant: "success",
      });
      setContacts((rows) => rows.filter((c) => c.id !== contact.id || archivedOnly));
      router.refresh();
    } else {
      toast({ title: "Couldn't archive", description: result.message, variant: "danger" });
    }
  }

  return (
    <div>
      {/* Controls */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
        <div className="relative flex-1 lg:max-w-md">
          <Input
            type="search"
            aria-label="Search people"
            placeholder="Search by name, email, organization, title or tag…"
            leadingIcon={<Search />}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={orgId || "__all__"} onValueChange={(v) => setOrgId(v === "__all__" ? "" : v)}>
            <SelectTrigger aria-label="Filter by organization" className="w-44">
              {orgId ? filterOptions.organizations.find((o) => o.id === orgId)?.name : "All organizations"}
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All organizations</SelectItem>
              {filterOptions.organizations.map((org) => (
                <SelectItem key={org.id} value={org.id}>
                  {org.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={tagId || "__all__"} onValueChange={(v) => setTagId(v === "__all__" ? "" : v)}>
            <SelectTrigger aria-label="Filter by tag" className="w-36">
              {tagId ? filterOptions.tags.find((t) => t.id === tagId)?.label : "All tags"}
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">All tags</SelectItem>
              {filterOptions.tags.map((tag) => (
                <SelectItem key={tag.id} value={tag.id}>
                  {tag.label} ({tag.count})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={sort} onValueChange={(v) => setSort(v as typeof sort)}>
            <SelectTrigger aria-label="Sort people" className="w-44">
              {sort === "recent" ? "Recently contacted" : sort === "name" ? "Name (A–Z)" : "Recently added"}
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="recent">Recently contacted</SelectItem>
              <SelectItem value="added">Recently added</SelectItem>
              <SelectItem value="name">Name (A–Z)</SelectItem>
            </SelectContent>
          </Select>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            <Checkbox checked={starredOnly} onCheckedChange={(v) => setStarredOnly(v === true)} aria-label="Favorites only" />
            Favorites
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            <Checkbox checked={archivedOnly} onCheckedChange={(v) => setArchivedOnly(v === true)} aria-label="Archived only" />
            Archived
          </label>
          <SegmentedControl
            aria-label="View mode"
            size="sm"
            value={view}
            onValueChange={(v) => setView(v as "cards" | "list")}
            options={[
              { value: "cards", label: "Cards" },
              { value: "list", label: "List" },
            ]}
          />
        </div>
      </div>

      {/* Duplicate suggestions entry */}
      {duplicatesCount > 0 && !archivedOnly && (
        <button
          type="button"
          onClick={() => setDuplicatesOpen(true)}
          className="mt-4 flex w-full items-center gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-left text-sm transition-colors hover:bg-amber-100/70"
        >
          <Copy className="size-4 shrink-0 text-amber-700" aria-hidden="true" />
          <span className="flex-1 text-amber-900">
            <span className="font-medium">
              {duplicatesCount} possible duplicate{duplicatesCount === 1 ? "" : "s"} to review
            </span>
            <span className="text-amber-800/80"> — same-name contacts that may be one person.</span>
          </span>
          <span className="text-xs font-medium text-amber-800">Review →</span>
        </button>
      )}

      <DuplicateBannerDialog
        open={duplicatesOpen}
        onOpenChange={setDuplicatesOpen}
        onResolved={() => {
          setDuplicatesCount((n) => Math.max(0, n - 1));
          router.refresh();
        }}
      />

      {/* Results */}
      <div className="mt-5">
        {loading && contacts.length === 0 ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <Card key={i}>
                <CardContent className="flex gap-3 pt-5">
                  <Skeleton className="size-10 rounded-full" />
                  <div className="flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/2" />
                    <Skeleton className="h-3 w-2/3" />
                    <Skeleton className="h-3 w-1/3" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        ) : contacts.length === 0 ? (
          <EmptyState
            icon={Users}
            title={query.trim() ? `No one matching “${query.trim()}”` : archivedOnly ? "No archived contacts" : "No contacts yet"}
            description={
              query.trim()
                ? "Try a different name, company, email or tag."
                : archivedOnly
                  ? "Contacts you archive will collect here, out of the way but searchable."
                  : "People appear automatically as you exchange emails and schedule meetings — or add someone yourself."
            }
            actions={
              !query.trim() && !archivedOnly ? (
                <Button size="sm" onClick={() => setCreateOpen(true)}>
                  <UserPlus aria-hidden="true" />
                  Add a contact
                </Button>
              ) : undefined
            }
          />
        ) : view === "cards" ? (
          <div className={cn("grid gap-4", contacts.some((c) => c.nextMeetingAt) ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2 xl:grid-cols-3")}>
            {contacts.map((contact) => (
              <ContactCardView
                key={contact.id}
                contact={contact}
                onStar={() => void toggleStar(contact)}
                onArchive={() => void toggleArchive(contact)}
              />
            ))}
          </div>
        ) : (
          <Card>
            <CardContent className="pt-2">
              <ul className="divide-y">
                {contacts.map((contact) => (
                  <ContactRowView
                    key={contact.id}
                    contact={contact}
                    onStar={() => void toggleStar(contact)}
                    onArchive={() => void toggleArchive(contact)}
                  />
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>

      <ContactFormDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        filterOptions={filterOptions}
        onSaved={() => {
          setCreateOpen(false);
          router.refresh();
          // Refetch with current filters.
          setContacts((rows) => rows);
          firstLoad.current = false;
          setLoading(true);
          const params = new URLSearchParams();
          if (debouncedQ) params.set("q", debouncedQ);
          if (orgId) params.set("org", orgId);
          if (tagId) params.set("tag", tagId);
          if (starredOnly) params.set("starred", "1");
          if (archivedOnly) params.set("archived", "1");
          params.set("sort", sort);
          fetch(`/api/people?${params.toString()}`)
            .then((r) => r.json())
            .then((data) => {
              if (data.ok) setContacts(data.contacts as DirectoryCard[]);
            })
            .finally(() => setLoading(false));
        }}
      />
    </div>
  );
}

/* ─── Card view ─────────────────────────────────────────────────────────── */

function ContactCardView({
  contact,
  onStar,
  onArchive,
}: {
  contact: DirectoryCard;
  onStar: () => void;
  onArchive: () => void;
}) {
  return (
    <Card className="group transition-colors hover:border-brand-200">
      <CardContent className="pt-5">
        <div className="flex items-start gap-3">
          <Link href={`/people/${contact.id}`} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
            <ContactAvatar name={contact.name} token={contact.avatarToken} />
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <Link
                href={`/people/${contact.id}`}
                className="truncate text-sm font-semibold text-foreground hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
              >
                {contact.name}
              </Link>
              <div className="flex shrink-0 items-center gap-0.5">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={contact.isStarred ? `Remove ${contact.name} from favorites` : `Add ${contact.name} to favorites`}
                  title={contact.isStarred ? "Remove from favorites" : "Add to favorites"}
                  onClick={onStar}
                >
                  <Star className={cn(contact.isStarred ? "fill-amber-400 text-amber-400" : "text-muted-foreground")} aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={contact.archived ? `Restore ${contact.name}` : `Archive ${contact.name}`}
                  title={contact.archived ? "Restore" : "Archive"}
                  onClick={onArchive}
                  className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                >
                  {contact.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
                </Button>
              </div>
            </div>
            {contact.title || contact.organization ? (
              <p className="truncate text-xs text-muted-foreground">
                {contact.title || "—"}
                {contact.organization ? ` · ${contact.organization}` : ""}
              </p>
            ) : null}
            <div className="mt-2 space-y-1">
              <p className="flex items-center gap-1.5 truncate text-xs text-subtle-foreground">
                <Mail className="size-3 shrink-0" aria-hidden="true" />
                {contact.emailAddress}
              </p>
              {contact.phone ? (
                <p className="flex items-center gap-1.5 text-xs text-subtle-foreground">
                  <Phone className="size-3 shrink-0" aria-hidden="true" />
                  {contact.phone}
                </p>
              ) : null}
            </div>
            {contact.tags.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1">
                {contact.tags.slice(0, 3).map((tag) => (
                  <TagChip key={tag.id} label={tag.label} colorToken={tag.colorToken} />
                ))}
              </div>
            )}
            <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
              <span title="Last recorded interaction">
                {contact.lastInteractionAt ? `Last contact ${relativeDay(contact.lastInteractionAt)}` : "No interaction yet"}
              </span>
              {contact.nextMeetingAt ? (
                <span className="flex items-center gap-1 font-medium text-brand-700">
                  <CalendarClock className="size-3" aria-hidden="true" />
                  {relativeDay(contact.nextMeetingAt)}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}

/* ─── List view ─────────────────────────────────────────────────────────── */

function ContactRowView({
  contact,
  onStar,
  onArchive,
}: {
  contact: DirectoryCard;
  onStar: () => void;
  onArchive: () => void;
}) {
  return (
    <li className="group flex items-center gap-3 py-3">
      <Link href={`/people/${contact.id}`} className="rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
        <ContactAvatar name={contact.name} token={contact.avatarToken} size="sm" />
      </Link>
      <div className="min-w-0 flex-1">
        <Link
          href={`/people/${contact.id}`}
          className="truncate text-sm font-medium text-foreground hover:text-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          {contact.name}
        </Link>
        <p className="truncate text-xs text-subtle-foreground">
          {contact.emailAddress}
          {contact.organization ? ` · ${contact.organization}` : ""}
          {contact.title ? ` · ${contact.title}` : ""}
        </p>
      </div>
      {contact.tags.length > 0 && (
        <div className="hidden shrink-0 gap-1 md:flex">
          {contact.tags.slice(0, 2).map((tag) => (
            <TagChip key={tag.id} label={tag.label} colorToken={tag.colorToken} />
          ))}
        </div>
      )}
      <div className="shrink-0 text-right text-xs text-muted-foreground">
        {contact.lastInteractionAt ? <p>{relativeDay(contact.lastInteractionAt)}</p> : <p>—</p>}
        {contact.nextMeetingAt ? <p className="text-brand-700">Next: {relativeDay(contact.nextMeetingAt)}</p> : null}
      </div>
      <div className="flex shrink-0 items-center gap-0.5">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={contact.isStarred ? `Remove ${contact.name} from favorites` : `Add ${contact.name} to favorites`}
          onClick={onStar}
        >
          <Star className={cn(contact.isStarred ? "fill-amber-400 text-amber-400" : "text-muted-foreground")} aria-hidden="true" />
        </Button>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={contact.archived ? `Restore ${contact.name}` : `Archive ${contact.name}`}
          onClick={onArchive}
          className="opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        >
          {contact.archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
        </Button>
      </div>
    </li>
  );
}

/* ─── Duplicate banner dialog (lightweight pointer to the full review) ──── */

function DuplicateBannerDialog({
  open,
  onOpenChange,
  onResolved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onResolved: () => void;
}) {
  const [suggestions, setSuggestions] = React.useState<
    { key: string; reason: string; contacts: { id: string; name: string; emailAddress: string }[] }[]
  >([]);
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    fetch("/api/people/merge")
      .then((r) => r.json())
      .then((data) => {
        if (data.ok) setSuggestions(data.suggestions);
      })
      .catch(() => undefined);
  }, [open]);

  async function merge(survivorId: string, mergedId: string) {
    setBusy(true);
    try {
      const response = await fetch("/api/people/merge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "execute", survivorId, mergedId }),
      });
      const data = await response.json();
      if (data.ok) {
        onResolved();
        setSuggestions((rows) =>
          rows
            .map((row) => ({ ...row, contacts: row.contacts.filter((c) => c.id !== mergedId) }))
            .filter((row) => row.contacts.length >= 2),
        );
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Possible duplicates</DialogTitle>
          <DialogDescription>
            Contacts with matching names. Merging is manual and reversible — nothing merges automatically.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {suggestions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No suggestions right now.</p>
          ) : (
            suggestions.map((suggestion) => (
              <div key={suggestion.key} className="rounded-lg border bg-surface p-3">
                <p className="text-xs font-medium text-muted-foreground">{suggestion.reason}</p>
                <ul className="mt-2 space-y-2">
                  {suggestion.contacts.map((contact) => (
                    <li key={contact.id} className="flex items-center gap-2 text-sm">
                      <ContactAvatar name={contact.name} size="sm" />
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{contact.name}</span>
                        <span className="block truncate text-xs text-subtle-foreground">{contact.emailAddress}</span>
                      </span>
                      {suggestion.contacts
                        .filter((other) => other.id !== contact.id)
                        .map((other) => (
                          <Button
                            key={other.id}
                            variant="outline"
                            size="sm"
                            disabled={busy}
                            onClick={() => void merge(contact.id, other.id)}
                            title={`Merge ${other.name} into ${contact.name}`}
                          >
                            Merge into this
                          </Button>
                        ))}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
          <p className="text-xs text-subtle-foreground">
            For a side-by-side comparison before merging, open the Duplicates tab under All People → Review duplicates.
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
