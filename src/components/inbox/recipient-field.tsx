"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { addressOf, isValidAddress, splitAddresses } from "@/lib/inbox/addresses";

interface Suggestion {
  id: string;
  name: string;
  emailAddress: string;
}

/**
 * Recipients as removable chips, with suggestions from the user's own contacts.
 * Typed text is reported through `onPendingChange`, so it is never lost when
 * the user sends without pressing Enter first.
 */
export function RecipientField({
  label,
  values,
  pending,
  onChange,
  onPendingChange,
  autoFocus,
  trailing,
}: {
  label: string;
  values: string[];
  pending: string;
  onChange: (values: string[]) => void;
  onPendingChange: (text: string) => void;
  autoFocus?: boolean;
  trailing?: React.ReactNode;
}) {
  const inputId = React.useId();
  const listId = React.useId();
  const [suggestions, setSuggestions] = React.useState<Suggestion[]>([]);
  const [active, setActive] = React.useState(0);
  const query = pending.trim();

  React.useEffect(() => {
    if (query.length < 2) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/people/search?q=${encodeURIComponent(query)}`, { signal: controller.signal })
        .then((response) => (response.ok ? response.json() : null))
        .then((body: { people?: { ref: string; name: string; email: string | null; organization: string | null }[] } | null) => {
          setSuggestions((body?.people ?? []).flatMap((item) => (item.email ? [{ id: item.ref, name: item.name, emailAddress: item.email, organization: item.organization }] : [])));
          setActive(0);
        })
        .catch(() => undefined); // suggestions are optional; typing keeps working
    }, 200);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  const taken = new Set(values.map(addressOf));
  const options = query.length < 2 ? [] : suggestions.filter((item) => !taken.has(item.emailAddress.toLowerCase()));

  function add(entries: string[]) {
    const next = [...values];
    for (const entry of entries) {
      if (!next.some((value) => addressOf(value) === addressOf(entry))) next.push(entry);
    }
    onChange(next);
    onPendingChange("");
    setSuggestions([]);
  }

  return (
    <div className="flex items-start gap-2 border-b border-border px-4 py-1.5">
      <label htmlFor={inputId} className="w-12 shrink-0 pt-1.5 text-[13px] text-muted-foreground">
        {label}
      </label>
      <div className="relative flex min-w-0 flex-1 flex-wrap items-center gap-1">
        {values.map((value) => {
          const valid = isValidAddress(value);
          return (
            <span
              key={value}
              title={value}
              className={cn(
                "inline-flex h-7 max-w-full items-center gap-1 rounded-md pl-2 pr-0.5 text-[13px]",
                valid ? "bg-surface-strong text-foreground" : "bg-danger-50 text-danger-700",
              )}
            >
              <span className="truncate">{value}</span>
              {valid ? null : <span className="sr-only">(not a valid address)</span>}
              <button
                type="button"
                aria-label={`Remove ${value}`}
                onClick={() => onChange(values.filter((item) => item !== value))}
                className="flex size-6 items-center justify-center rounded text-subtle-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </span>
          );
        })}
        <input
          id={inputId}
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={options.length > 0 ? `${listId}-${active}` : undefined}
          type="text"
          inputMode="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          autoFocus={autoFocus}
          value={pending}
          onChange={(event) => {
            const text = event.target.value;
            // Typing a separator or pasting a list turns text into chips.
            if (/[,;\n]\s*$/.test(text) || splitAddresses(text).length > 1) add(splitAddresses(text));
            else onPendingChange(text);
          }}
          onBlur={() => {
            if (query) add(splitAddresses(query));
          }}
          onKeyDown={(event) => {
            if (event.key === "Backspace" && !pending && values.length > 0) onChange(values.slice(0, -1));
            else if (options.length > 0 && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
              event.preventDefault();
              setActive((active + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
            } else if (event.key === "Escape" && options.length > 0) {
              event.stopPropagation();
              event.preventDefault();
              setSuggestions([]);
            } else if ((event.key === "Enter" || event.key === "Tab") && query && !event.metaKey && !event.ctrlKey) {
              if (event.key === "Enter") event.preventDefault();
              add(options[active] ? [options[active].emailAddress] : splitAddresses(query));
            }
          }}
          className="h-7 min-w-10 flex-1 bg-transparent text-[16px] text-foreground outline-none sm:text-[13px]"
        />
        {options.length > 0 ? (
          <ul id={listId} role="listbox" aria-label="Suggested contacts" className="absolute left-0 top-full z-20 mt-1 w-full max-w-sm rounded-xl border bg-elevated p-1 shadow-lg">
            {options.map((item, index) => (
              <li
                key={item.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={index === active}
                onPointerDown={(event) => {
                  event.preventDefault(); // keep focus in the field
                  add([item.emailAddress]);
                }}
                className={cn("cursor-default rounded-md px-2.5 py-1.5", index === active && "bg-surface-strong")}
              >
                <p className="truncate text-[13px] font-medium text-foreground">{item.name}</p>
                <p className="truncate text-caption text-muted-foreground">{item.emailAddress}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {trailing}
    </div>
  );
}
