"use client";

import * as React from "react";
import { X } from "lucide-react";
import { inputControlClass } from "@/components/ui/input";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { validateEmail } from "@/lib/validation";
import { fetchPeople } from "./api";
import type { FormGuest } from "./event-form";

/** Guest list with suggestions from contacts and colleagues. */
export function PeopleInput({ id, guests, onChange }: { id: string; guests: FormGuest[]; onChange: (guests: FormGuest[]) => void }) {
  const [text, setText] = React.useState("");
  const [options, setOptions] = React.useState<{ emailAddress: string; name: string }[]>([]);
  const [active, setActive] = React.useState(0);
  const [error, setError] = React.useState<string | null>(null);
  const latest = React.useRef(0);
  const listId = `${id}-options`;

  function search(value: string) {
    setText(value);
    setError(null);
    const run = ++latest.current;
    if (!value.trim()) {
      setOptions([]);
      return;
    }
    window.setTimeout(async () => {
      if (run !== latest.current) return;
      const found = await fetchPeople(value).catch(() => []);
      if (run !== latest.current) return;
      setOptions(found.filter((person) => !guests.some((guest) => guest.emailAddress === person.emailAddress)));
      setActive(0);
    }, 160);
  }

  function add(person: { emailAddress: string; name?: string }) {
    latest.current += 1;
    const emailAddress = person.emailAddress.toLowerCase();
    if (!guests.some((guest) => guest.emailAddress === emailAddress)) onChange([...guests, { ...person, emailAddress, optional: false }]);
    setText("");
    setOptions([]);
    setError(null);
  }

  /** Accepts one address or a pasted list. */
  function addTyped(): boolean {
    const addresses = text.split(/[\s,;<>]+/).filter((part) => part.includes("@"));
    if (addresses.length === 0 || addresses.some((address) => validateEmail(address) !== null)) return false;
    const known = new Set(guests.map((guest) => guest.emailAddress));
    const fresh = [...new Set(addresses.map((address) => address.toLowerCase()))].filter((address) => !known.has(address));
    onChange([...guests, ...fresh.map((emailAddress) => ({ emailAddress, optional: false }))]);
    setText("");
    setOptions([]);
    return true;
  }

  return (
    <div className="space-y-2">
      <div className="relative">
        <input
          id={id}
          value={text}
          onChange={(event) => search(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && options.length) {
              event.preventDefault();
              setActive((active + 1) % options.length);
            } else if (event.key === "ArrowUp" && options.length) {
              event.preventDefault();
              setActive((active - 1 + options.length) % options.length);
            } else if (event.key === "Escape" && options.length) {
              event.stopPropagation();
              setOptions([]);
            } else if ((event.key === "Enter" || event.key === ",") && text.trim()) {
              event.preventDefault();
              if (addTyped()) return;
              if (options[active]) add(options[active]);
              else setError("Enter a full email address, or choose a contact");
            }
          }}
          onBlur={() => {
            if (text.includes("@")) addTyped();
            window.setTimeout(() => setOptions([]), 150);
          }}
          placeholder="Name or email address"
          autoComplete="off"
          role="combobox"
          aria-expanded={options.length > 0}
          aria-controls={listId}
          aria-activedescendant={options.length ? `${listId}-${active}` : undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          className={cn(inputControlClass, "h-9 px-3")}
        />
        {options.length > 0 ? (
          <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-10 mt-1 max-h-56 overflow-y-auto rounded-xl border bg-elevated p-1 shadow-lg">
            {options.map((option, index) => (
              <li key={option.emailAddress} id={`${listId}-${index}`} role="option" aria-selected={index === active}>
                <button
                  type="button"
                  tabIndex={-1}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => add(option)}
                  className={cn("flex w-full items-baseline gap-2 rounded-md px-2.5 py-1.5 text-left text-body", index === active && "bg-surface-strong")}
                >
                  <span className="truncate font-medium">{option.name}</span>
                  <span className="truncate text-caption text-subtle-foreground">{option.emailAddress}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs font-medium text-danger-700">
          {error}
        </p>
      ) : null}
      {guests.length ? (
        <ul className="divide-y rounded-lg border">
          {guests.map((guest) => (
            <li key={guest.emailAddress} className="flex min-h-10 items-center gap-2 py-1 pl-3 pr-1">
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[13px] font-medium">{guest.name || guest.emailAddress}</span>
                {guest.name && guest.name !== guest.emailAddress ? <span className="block truncate text-caption text-subtle-foreground">{guest.emailAddress}</span> : null}
              </span>
              <Tooltip content={guest.optional ? "Make required" : "Make optional"}>
                <button
                  type="button"
                  aria-pressed={guest.optional}
                  onClick={() => onChange(guests.map((item) => (item === guest ? { ...item, optional: !item.optional } : item)))}
                  className={cn(
                    "rounded-md px-2 py-1 text-caption transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                    guest.optional ? "font-medium text-foreground" : "text-subtle-foreground",
                  )}
                >
                  {guest.optional ? "Optional" : "Required"}
                </button>
              </Tooltip>
              <button
                type="button"
                aria-label={`Remove ${guest.name || guest.emailAddress}`}
                onClick={() => onChange(guests.filter((item) => item !== guest))}
                className="flex size-8 items-center justify-center rounded-md text-subtle-foreground hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
