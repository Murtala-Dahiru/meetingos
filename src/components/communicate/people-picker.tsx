"use client";

import * as React from "react";
import { Check, Search, X } from "lucide-react";
import { useChat } from "@/components/communicate/chat-provider";
import { GuestTag, PersonAvatar } from "@/components/communicate/shared";
import { Input } from "@/components/ui/input";
import { api } from "@/lib/communicate/client";
import type { PersonView } from "@/lib/communicate/model";
import { cn } from "@/lib/utils";

/** Finds people of the organization, and its guests. */
export function PeoplePicker({ picked, onChange, exclude = [], single, onPick }: { picked: PersonView[]; onChange?: (people: PersonView[]) => void; exclude?: string[]; single?: boolean; onPick?: (person: PersonView) => void }) {
  const me = useChat((chat) => chat.me);
  const [query, setQuery] = React.useState("");
  const [found, setFound] = React.useState<{ people: PersonView[] | null; problem?: string }>({ people: null });
  React.useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const result = await api<PersonView[]>(`people?q=${encodeURIComponent(query.trim())}`, { signal: controller.signal });
      if (!controller.signal.aborted) setFound(result.ok ? { people: result.data } : { people: [], problem: result.message });
    }, query ? 180 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);
  const has = (person: PersonView) => picked.some((item) => item.id === person.id);
  const choose = (person: PersonView) => {
    if (single) return onPick?.(person);
    onChange?.(has(person) ? picked.filter((item) => item.id !== person.id) : [...picked, person]);
    setQuery("");
  };
  const people = found.people?.filter((person) => !exclude.includes(person.id));
  return (
    <div className="space-y-2">
      {picked.length > 0 ? (
        <ul aria-label="Chosen people" className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
          {picked.map((person) => (
            <li key={person.id} className="flex items-center gap-1 rounded-full bg-surface-strong py-0.5 pl-2.5 pr-1 text-[13px]">{person.name}<button type="button" onClick={() => choose(person)} aria-label={`Remove ${person.name}`} className="rounded-full p-0.5 hover:bg-border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"><X className="size-3.5" aria-hidden="true" /></button></li>
          ))}
        </ul>
      ) : null}
      <Input
        leadingIcon={<Search />}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && people?.[0]) {
            event.preventDefault();
            choose(people[0]);
          }
          if (event.key === "Backspace" && !query && picked.length) onChange?.(picked.slice(0, -1));
        }}
        placeholder="Search by name or email"
        aria-label="Search people"
        autoComplete="off"
        autoFocus
      />
      <div className="-mx-2 h-56 overflow-y-auto" aria-busy={!people}>
        {people?.map((person) => (
          <button key={person.id} type="button" onClick={() => choose(person)} aria-pressed={single ? undefined : has(person)} className={cn("flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60")}>
            <PersonAvatar id={person.id} name={person.name} />
            <span className="min-w-0 flex-1"><span className="flex items-center gap-2 text-[13px] font-medium"><span className="truncate">{person.name}{person.id === me ? " (you)" : ""}</span>{person.guest ? <GuestTag company={person.company} /> : null}</span>{person.email ? <span className="block truncate text-caption text-muted-foreground">{person.email}</span> : null}</span>
            {!single && has(person) ? <Check className="size-4 shrink-0 text-brand-600" aria-hidden="true" /> : null}
          </button>
        ))}
        {people?.length === 0 ? <p className="px-2 py-8 text-center text-[13px] leading-5 text-muted-foreground">{found.problem ?? (query ? `Nobody found for “${query}”.` : "Nobody else is here yet. Invite people under Settings, Members.")}</p> : null}
      </div>
    </div>
  );
}
