"use client";

import * as React from "react";
import Link from "next/link";
import { useNow } from "@/components/inbox/shared";
import { AVATAR_TOKENS } from "@/lib/server/people/model";
import { hueOf } from "@/components/ui/avatar";
import { daysAway, displayYear, showTime } from "@/lib/display-clock";
import { cn, getInitials } from "@/lib/utils";

/** Small pieces the People screens share. */

const TONES: Record<string, string> = {
  brand: "border-border bg-surface-strong text-muted-foreground",
  slate: "border-border bg-surface-strong text-muted-foreground",
  sky: "border-info-200 bg-info-50 text-info-700",
  emerald: "border-success-200 bg-success-50 text-success-700",
  amber: "border-warning-200 bg-warning-50 text-warning-700",
  violet: "border-brand-200 bg-brand-50 text-brand-700",
  rose: "border-danger-200 bg-danger-50 text-danger-700",
};
const toneOf = (token: string) => TONES[token] ?? TONES.slate!;
export const TONE_NAMES: Record<(typeof AVATAR_TOKENS)[number], string> = { brand: "Default", sky: "Sky", emerald: "Green", amber: "Amber", violet: "Blue", rose: "Red", slate: "Gray" };
/** "brand" and "slate" look the same, so only one of them is offered. */
export const COLORS = AVATAR_TOKENS.filter((token) => token !== "brand");

const SIZES = { xs: "size-6 text-2xs", sm: "size-8 text-caption", md: "size-9 text-[13px]", lg: "size-10 text-sm", xl: "size-14 text-title-3" };

/** A chosen colour wins; otherwise the person keeps the colour their name has everywhere else. */
export function PersonMark({ name, token = "brand", size = "md", className }: { name: string; token?: string; size?: keyof typeof SIZES; className?: string }) {
  const personal = token === "brand" || !(token in TONES);
  return (
    <span
      aria-hidden="true"
      style={personal ? ({ "--avatar-hue": hueOf(name) } as React.CSSProperties) : undefined}
      className={cn(
        "flex shrink-0 select-none items-center justify-center rounded-full font-semibold",
        personal ? "bg-[oklch(0.92_0.045_var(--avatar-hue))] text-[oklch(0.41_0.1_var(--avatar-hue))] dark:bg-[oklch(0.34_0.055_var(--avatar-hue))] dark:text-[oklch(0.89_0.06_var(--avatar-hue))]" : cn("border", toneOf(token)),
        SIZES[size],
        className,
      )}
    >
      {getInitials(name)}
    </span>
  );
}

export function OrgMark({ name, token = "brand", size = "md", className }: { name: string; token?: string; size?: keyof typeof SIZES; className?: string }) {
  return (
    <span aria-hidden="true" className={cn("flex shrink-0 select-none items-center justify-center rounded-lg border font-medium", toneOf(token), SIZES[size], className)}>
      {getInitials(name)}
    </span>
  );
}

export function TagChip({ label, colorToken = "slate", className }: { label: string; colorToken?: string; className?: string }) {
  return <span className={cn("inline-flex max-w-40 items-center rounded-full border px-2 py-px text-2xs font-medium", toneOf(colorToken), className)}><span className="truncate">{label}</span></span>;
}

export function ColorPicker({ value, onChange, label }: { value: string; onChange: (token: (typeof AVATAR_TOKENS)[number]) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1.5">
      {COLORS.map((token) => (
        <button
          key={token}
          type="button"
          role="radio"
          aria-checked={value === token || (value === "brand" && token === "slate")}
          aria-label={TONE_NAMES[token]}
          title={TONE_NAMES[token]}
          onClick={() => onChange(token)}
          className={cn("size-7 rounded-full border transition-shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 aria-checked:ring-2 aria-checked:ring-foreground aria-checked:ring-offset-2 aria-checked:ring-offset-background", toneOf(token))}
        />
      ))}
    </div>
  );
}

/* ─── Dates ─────────────────────────────────────────────────────────────── */

/** Calendar days, not 24-hour spans: tomorrow at 9 is "Tomorrow" all day. */
export function dayLabel(iso: string, now: number): string {
  const days = daysAway(iso, now);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  if (days === -1) return "Yesterday";
  if (days > 1 && days < 7) return showTime(iso, { weekday: "long" });
  if (days < 0 && days > -7) return `${-days} days ago`;
  return showTime(iso, { month: "short", day: "numeric", ...(displayYear(iso) === displayYear(now) ? {} : { year: "numeric" }) });
}

/** A day in the reader's own time zone; blank while rendering on the server. */
export function Day({ iso, time = false, inline = false, className }: { iso: string; time?: boolean; /** Inside a sentence: "today". */ inline?: boolean; className?: string }) {
  const now = useNow();
  return (
    <time dateTime={iso} title={now ? showTime(iso, { dateStyle: "full", timeStyle: "short" }) : undefined} className={cn("whitespace-nowrap", className)}>
      {now ? (inline ? dayLabel(iso, now).replace(/^(Today|Tomorrow|Yesterday)$/, (word) => word.toLowerCase()) : dayLabel(iso, now)) : ""}
      {now && time ? `, ${showTime(iso, { hour: "numeric", minute: "2-digit" })}` : ""}
    </time>
  );
}

/* ─── Requests ──────────────────────────────────────────────────────────── */

export type Reply<T = object> = ({ ok: true } & T) | { ok: false; message: string; code?: string; contactId?: string };

/** One request to the People API. Never throws: a failure comes back as a message to show. */
export async function send<T = object>(url: string, init?: { method?: string; body?: unknown; signal?: AbortSignal }): Promise<Reply<T>> {
  try {
    const response = await fetch(url, {
      method: init?.method ?? (init?.body === undefined ? "GET" : "POST"),
      signal: init?.signal,
      cache: "no-store",
      ...(init?.body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(init.body) }),
    });
    if (response.status === 401) return { ok: false, code: "signed-out", message: "You were signed out. Sign in again to continue." };
    const body = (await response.json().catch(() => null)) as Reply<T> | null;
    return body ?? { ok: false, message: "Something went wrong. Try again." };
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") return { ok: false, code: "aborted", message: "" };
    return { ok: false, message: "You appear to be offline. Check your connection and try again." };
  }
}

export const contactOp = <T = object,>(contactId: string, body: Record<string, unknown>) => send<T>(`/api/people/${contactId}/ops`, { body });

/** Reads one section when it is shown, and again after `reload`. Older data stays visible meanwhile. */
export function useSection<T>(url: string): { data: T | null; error: string | null; loading: boolean; reload: () => void } {
  const [state, setState] = React.useState<{ url: string; data: T | null; error: string | null }>({ url: "", data: null, error: null });
  const [round, setRound] = React.useState(0);
  const [settled, setSettled] = React.useState("");
  const request = `${round} ${url}`;
  React.useEffect(() => {
    const controller = new AbortController();
    // A tick later, so a section opened and left at once never asks.
    const timer = window.setTimeout(() => {
      void send<{ data: T }>(url, { signal: controller.signal }).then((result) => {
        if (controller.signal.aborted) return;
        setState((previous) => (result.ok ? { url, data: result.data, error: null } : { url, data: previous.data, error: result.message }));
        setSettled(request);
      });
    });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, request]);
  const reload = React.useCallback(() => setRound((value) => value + 1), []);
  return { data: state.data, error: settled === request ? state.error : null, loading: settled !== request, reload };
}

/* ─── Layout ────────────────────────────────────────────────────────────── */

export function Section({ title, action, children, className }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const id = React.useId();
  return (
    <section aria-labelledby={id} className={cn("min-w-0", className)}>
      <div className="flex min-h-8 items-center justify-between gap-3 border-b pb-1.5">
        <h2 id={id} className="text-[13px] font-semibold text-foreground">
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export const Quiet = ({ children }: { children: React.ReactNode }) => <p className="py-4 text-[13px] leading-5 text-muted-foreground">{children}</p>;

export const linkClass = "rounded-sm font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60";
export const TextLink = ({ className, ...props }: React.ComponentPropsWithRef<typeof Link>) => <Link className={cn("text-[13px]", linkClass, className)} {...props} />;

export const ListSkeleton = ({ rows = 5 }: { rows?: number }) => (
  <div role="status" aria-label="Loading" className="divide-y">
    {Array.from({ length: rows }, (_, index) => (
      <div key={index} className="flex items-center gap-3 py-3.5">
        <span className="size-8 shrink-0 animate-pulse rounded-full bg-surface-strong" />
        <span className="flex-1 space-y-2">
          <span className="block h-3.5 w-1/3 animate-pulse rounded bg-surface-strong" />
          <span className="block h-3 w-1/2 animate-pulse rounded bg-surface-strong" />
        </span>
      </div>
    ))}
  </div>
);
