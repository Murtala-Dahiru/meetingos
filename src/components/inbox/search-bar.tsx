"use client";

import * as React from "react";
import { ListFilter, Search, X } from "lucide-react";
import { Labelled } from "@/components/inbox/follow-up-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

export interface InboxSearchState {
  q: string;
  accountId: string | null;
  hasAttachment: boolean;
  unreadOnly: boolean;
  starredOnly: boolean;
  from: string | null;
  to: string | null;
  person: string | null;
  label: string | null;
}

export type ParamPatch = Record<string, string | null>;

export const NO_FILTERS: ParamPatch = { q: null, att: null, unread: null, starred: null, from: null, to: null, person: null, account: null, label: null };

export function SearchBar({
  state,
  inputRef,
  onChange,
}: {
  state: InboxSearchState;
  inputRef: React.Ref<HTMLInputElement>;
  onChange: (patch: ParamPatch) => void;
}) {
  const [text, setText] = React.useState(state.q);
  const [applied, setApplied] = React.useState(state.q);
  const [submitted, setSubmitted] = React.useState(state.q);

  // Follow the address bar (Back, Clear) without fighting the user's typing.
  if (applied !== state.q) {
    setApplied(state.q);
    if (state.q !== submitted) {
      setSubmitted(state.q);
      setText(state.q);
    }
  }

  const submit = (value: string) => {
    setSubmitted(value);
    onChange({ q: value || null });
  };
  const latest = React.useRef(submit);
  React.useEffect(() => {
    latest.current = submit;
  });
  React.useEffect(() => {
    const value = text.trim();
    if (value === submitted) return;
    const timer = window.setTimeout(() => latest.current(value), 350);
    return () => window.clearTimeout(timer);
  }, [text, submitted]);

  const active = [state.hasAttachment, state.unreadOnly, state.starredOnly, state.from, state.to, state.person].filter(Boolean).length;

  return (
    <div className="flex shrink-0 items-center gap-1.5 border-b border-border px-3 py-2" role="search">
      <div className="min-w-0 flex-1">
        <Input
          ref={inputRef}
          type="text"
          enterKeyHint="search"
          aria-label="Search mail"
          placeholder="Search mail"
          leadingIcon={<Search aria-hidden="true" />}
          className="h-8 max-md:h-10 max-md:text-[16px]"
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") submit(text.trim());
            if (event.key === "Escape") {
              if (text) {
                setText("");
                submit("");
              } else event.currentTarget.blur();
            }
          }}
          trailingSlot={
            text ? (
              <button
                type="button"
                aria-label="Clear search"
                className="rounded p-0.5 text-subtle-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                onClick={() => {
                  setText("");
                  submit("");
                }}
              >
                <X className="size-4" aria-hidden="true" />
              </button>
            ) : undefined
          }
        />
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button variant={active ? "secondary" : "ghost"} size={active ? "sm" : "icon-sm"} className="max-md:h-10 max-md:min-w-10" aria-label={active ? `Filters, ${active} on` : "Filters"}>
            <ListFilter className={cn(active > 0 && "text-brand-600")} aria-hidden="true" />
            {active || null}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-80 space-y-4">
          <div className="space-y-2.5">
            <Toggle label="Unread" checked={state.unreadOnly} onChange={(on) => onChange({ unread: on ? "1" : null })} />
            <Toggle label="Starred" checked={state.starredOnly} onChange={(on) => onChange({ starred: on ? "1" : null })} />
            <Toggle label="Has an attachment" checked={state.hasAttachment} onChange={(on) => onChange({ att: on ? "1" : null })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Labelled label="Since">
              <Input type="date" className="px-2" value={state.from ?? ""} max={state.to ?? undefined} onChange={(event) => onChange({ from: event.target.value || null })} />
            </Labelled>
            <Labelled label="Until">
              <Input type="date" className="px-2" value={state.to ?? ""} min={state.from ?? undefined} onChange={(event) => onChange({ to: event.target.value || null })} />
            </Labelled>
          </div>
          {state.person ? (
            <Button variant="outline" size="xs" className="max-w-full" onClick={() => onChange({ person: null })}>
              <span className="truncate">Only with {state.person}</span>
              <X aria-hidden="true" />
            </Button>
          ) : null}
          <p className="text-caption text-subtle-foreground">
            In the search field you can also type from:, to:, subject:, has:followup or a &quot;quoted phrase&quot;.
          </p>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="flex items-center gap-2.5 text-[13px] text-foreground">
      <input type="checkbox" className="size-4 accent-brand-600" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      {label}
    </label>
  );
}
