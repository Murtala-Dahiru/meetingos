"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Inbox,
  LogOut,
  Mail,
  MessagesSquare,
  Play,
  Settings,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useChat } from "@/components/communicate/chat-provider";
import { PersonFace } from "@/components/people/person-identity";
import { PersonMark, send } from "@/components/people/shared";
import { personHref } from "@/lib/people/identity";
import { useRecentPeople } from "@/lib/people/recent";
import type { HitKind, PersonHit } from "@/lib/server/people/search";
import { modules } from "@/lib/config";
import { useAccount } from "@/lib/account-context";
import { searchSettings } from "@/lib/settings/catalog";
import { beforeSignOut } from "@/lib/communicate/before-sign-out";
import { routes } from "@/lib/routes";

const KIND: Record<HitKind, string> = { contact: "Contact", colleague: "Colleague", connection: "Connected", guest: "In a conversation", shared: "Shared contact", found: "On MeetingOS" };

const rowOf = (term: string, person: PersonHit) => `${term} ${person.name} ${person.ref}`.trim();

/** Global ⌘K palette: find people, navigate every module, settings section, and preview surface. */
export function CommandMenu({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();

  const [text, setText] = React.useState("");
  const [found, setFound] = React.useState<{ term: string; people: PersonHit[] }>({ term: "", people: [] });
  const me = useChat((chat) => chat.me);
  const { recent, read, remember } = useRecentPeople(me ?? "");
  const term = text.trim();
  const [selected, setSelected] = React.useState("");
  const working = useAccount()?.activeOrganization;
  const settings = searchSettings(term, { admin: working?.role !== "member", personal: working?.personal ?? true }, 5);

  React.useEffect(() => {
    if (open) read();
  }, [open, read]);
  const searching = term.length >= 2 && found.term !== term;

  React.useEffect(() => {
    if (!open || term.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void send<{ people: PersonHit[] }>(`/api/people/search?q=${encodeURIComponent(term)}`, { signal: controller.signal }).then((result) => {
        if (controller.signal.aborted) return;
        const people = result.ok ? result.people : [];
        setFound({ term, people });
        // Enter opens the person found, not a page that happened to be listed before.
        setSelected(people[0] ? rowOf(term, people[0]) : `${term} search mail`);
      });
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [open, term]);

  function change(value: boolean) {
    if (!value) setText("");
    onOpenChange(value);
  }

  function go(href: string) {
    change(false);
    router.push(href);
  }

  function openPerson(person: { ref: string; name: string; detail: string }) {
    remember({ ref: person.ref, name: person.name, detail: person.detail });
    go(personHref(person.ref));
  }

  async function signOut() {
    change(false);
    await beforeSignOut();
    await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => undefined);
    router.replace(routes.signIn);
    router.refresh();
  }

  return (
    <CommandDialog open={open} onOpenChange={change} title="Search MeetingOS" selected={selected} onSelectedChange={setSelected}>
      <CommandInput placeholder="Search people, mail, pages and actions" value={text} onValueChange={setText} />
      <CommandList>
        <CommandEmpty>{searching ? "Searching…" : "No results found."}</CommandEmpty>

        {term.length === 0 && recent.length > 0 ? (
          <CommandGroup heading="Recent people">
            {recent.map((person) => (
              <CommandItem key={person.ref} value={`recent ${person.name} ${person.ref}`} onSelect={() => openPerson(person)}>
                <PersonMark name={person.name} size="xs" />
                <span className="truncate">{person.name}</span>
                <span className="truncate text-muted-foreground">{person.detail}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : null}

        {/* Shown in one go, so Enter opens the person and not whichever row came first. */}
        {term.length >= 2 && !searching ? (
          <CommandGroup heading="People, mail and messages">
            {found.people.map((person) => (
              // The typed text is part of the value: the server decided what matches.
              <CommandItem key={person.ref} value={rowOf(term, person)} onSelect={() => openPerson({ ref: person.ref, name: person.name, detail: person.organization ?? KIND[person.kind] })}>
                <PersonFace name={person.name} photo={person.photo} avatarToken={person.avatarToken} size="xs" />
                <span className="truncate">{person.name}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">{[person.handle ? `@${person.handle}` : null, person.title, person.organization].filter(Boolean).join(", ") || person.email}</span>
                <span className="shrink-0 text-caption text-muted-foreground">{KIND[person.kind]}</span>
              </CommandItem>
            ))}
            <CommandItem value={`${term} search mail`} onSelect={() => go(`/inbox?q=${encodeURIComponent(term)}`)}>
              <Mail aria-hidden="true" />
              Search mail for “{term}”
            </CommandItem>
            <CommandItem value={`${term} search messages communicate`} onSelect={() => go(`/communicate/search?q=${encodeURIComponent(term)}`)}>
              <MessagesSquare aria-hidden="true" />
              Search messages for “{term}”
            </CommandItem>
          </CommandGroup>
        ) : null}

        <CommandGroup heading="Navigation">
          {modules.map((module) => (
            <CommandItem key={module.id} value={`${module.name} ${module.fullName}`} onSelect={() => go(module.href)}>
              <module.icon aria-hidden="true" />
              {module.fullName}
            </CommandItem>
          ))}
        </CommandGroup>

        {/* Every setting is found by what it's called or what people call it. */}
        {settings.length > 0 ? (
          <CommandGroup heading="Settings">
            {settings.map((hit) => (
              <CommandItem key={hit.key} value={`${term} ${hit.title} setting ${hit.key}`} onSelect={() => go(hit.href)}>
                <Settings aria-hidden="true" />
                <span className="min-w-0 truncate">{hit.title}</span>
                <span className="ml-auto truncate pl-3 text-caption text-muted-foreground">{hit.place}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        ) : term ? null : (
          <CommandGroup heading="Settings">
            <CommandItem value="settings" onSelect={() => go(routes.settings.root)}>
              <Settings aria-hidden="true" />
              Settings
            </CommandItem>
          </CommandGroup>
        )}

        <CommandGroup heading="Actions">
          <CommandItem value="preview meeting workspace video" onSelect={() => go(routes.app.meetingWorkspace("preview"))}>
            <Play aria-hidden="true" />
            Open the meeting workspace preview
          </CommandItem>
          <CommandItem value="onboarding setup wizard" onSelect={() => go(routes.onboarding)}>
            <CalendarDays aria-hidden="true" />
            Re-run onboarding
          </CommandItem>
          <CommandItem value="inbox email" onSelect={() => go(routes.app.inbox)}>
            <Inbox aria-hidden="true" />
            Go to inbox
          </CommandItem>
          <CommandItem value="sign out logout" onSelect={() => void signOut()}>
            <LogOut aria-hidden="true" />
            Sign out
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
