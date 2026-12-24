"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight, Lock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { reportSave, retrySave, saveSnapshot, subscribeSave } from "@/lib/settings/sync";
import { cn } from "@/lib/utils";

/** The parts every settings page is made of. Rows with hairlines; no boxes. */

export function SettingsPage({ title, description, children }: { title: string; description: string; children: React.ReactNode }) {
  return (
    <>
      <header>
        <h1 className="text-title-2 font-semibold text-foreground">{title}</h1>
        <p className="mt-1 max-w-xl text-body text-muted-foreground">{description}</p>
      </header>
      <div className="mt-8 space-y-11">{children}</div>
    </>
  );
}

const found = "scroll-mt-20 rounded-lg transition-shadow duration-300 data-[found=true]:shadow-[0_0_0_8px_var(--color-brand-50)] data-[found=true]:bg-brand-50";

export function SettingsSection({ id, title, description, action, children, className }: { id?: string; title: string; description?: React.ReactNode; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  const heading = React.useId();
  return (
    <section id={id} aria-labelledby={heading} tabIndex={-1} className={cn("outline-none", found, className)}>
      <div className="flex min-h-9 flex-wrap items-end justify-between gap-x-4 gap-y-2 border-b pb-2">
        <div className="min-w-0 flex-1 basis-60">
          <h2 id={heading} className="text-[15px] font-semibold leading-6 text-foreground">{title}</h2>
          {description ? <p className="mt-0.5 max-w-xl text-[13px] leading-5 text-muted-foreground">{description}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** One setting: what it is on the left, the control on the right, below each other on a phone. */
export function SettingsRow({ id, title, description, htmlFor, children, wrap = true }: { id?: string; title: React.ReactNode; description?: React.ReactNode; htmlFor?: string; children?: React.ReactNode; /** A small control stays beside the text on a phone too. */ wrap?: boolean }) {
  return (
    <div id={id} tabIndex={id ? -1 : undefined} className={cn("flex gap-x-8 gap-y-3 border-b py-4 outline-none last:border-b-0", wrap ? "flex-col sm:flex-row sm:items-center sm:justify-between" : "items-center justify-between", id && found)}>
      <div className="min-w-0 flex-1">
        {htmlFor ? <label htmlFor={htmlFor} className="block cursor-pointer text-body font-medium text-foreground">{title}</label> : <p className="text-body font-medium text-foreground">{title}</p>}
        {description ? <div id={htmlFor ? `${htmlFor}-text` : undefined} className="mt-0.5 max-w-lg break-words text-[13px] leading-5 text-muted-foreground">{description}</div> : null}
      </div>
      {children ? <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div> : null}
    </div>
  );
}

export function SettingsToggle({ id, title, description, checked, onChange, disabled, locked }: { id: string; title: string; description?: React.ReactNode; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean; /** Why it can't be changed here. */ locked?: string | null }) {
  const control = `${id}-switch`;
  return (
    <SettingsRow id={id} title={title} htmlFor={control} wrap={false} description={locked ? <>{description}{description ? " " : ""}<span className="inline-flex items-center gap-1 text-foreground"><Lock className="size-3" aria-hidden="true" />{locked}</span></> : description}>
      <Switch id={control} checked={checked} disabled={disabled || Boolean(locked)} aria-describedby={description || locked ? `${control}-text` : undefined} onCheckedChange={(on) => onChange(on === true)} className="max-sm:before:absolute max-sm:before:-inset-3 max-sm:relative" />
    </SettingsRow>
  );
}

export interface SettingsChoice<T extends string> {
  value: T;
  label: string;
}
export function SettingsSelect<T extends string>({ id, title, description, value, options, onChange, disabled, width = "sm:w-60" }: { id: string; title: string; description?: React.ReactNode; value: T; options: readonly SettingsChoice<T>[]; onChange: (value: T) => void; disabled?: boolean; width?: string }) {
  const control = `${id}-select`;
  return (
    <SettingsRow id={id} title={title} description={description} htmlFor={control}>
      <Select value={value} onValueChange={(next) => onChange(next as T)} disabled={disabled}>
        <SelectTrigger id={control} className={cn("w-full max-sm:h-11", width)} aria-describedby={description ? `${control}-text` : undefined}><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{options.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
      </Select>
    </SettingsRow>
  );
}
export function SettingsSegments<T extends string>({ id, title, description, value, options, onChange }: { id: string; title: string; description?: React.ReactNode; value: T; options: SettingsChoice<T>[]; onChange: (value: T) => void }) {
  return (
    <SettingsRow id={id} title={title} description={description}>
      <SegmentedControl className="max-sm:[&_span]:py-3" aria-label={title} value={value} onValueChange={onChange} options={options} />
    </SettingsRow>
  );
}
export function SettingsInput({ id, title, description, ...input }: { id: string; title: string; description?: React.ReactNode } & Omit<React.ComponentProps<typeof Input>, "id" | "title">) {
  const control = `${id}-input`;
  return (
    <SettingsRow id={id} title={title} description={description} htmlFor={control}>
      <Input id={control} className="w-full max-sm:h-11 sm:w-72" aria-describedby={description ? `${control}-text` : undefined} {...input} />
    </SettingsRow>
  );
}

/** A way to where a setting lives, with what it is now. */
export function SettingsLink({ id, title, description, href, value }: { id?: string; title: string; description?: React.ReactNode; href: string; value?: React.ReactNode }) {
  return (
    <Link href={href} id={id} className={cn("group flex min-h-14 items-center gap-4 border-b py-3.5 last:border-b-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60", found)}>
      <span className="min-w-0 flex-1">
        <span className="block text-body font-medium text-foreground group-hover:text-brand-700">{title}</span>
        {description ? <span className="mt-0.5 block max-w-lg text-[13px] leading-5 text-muted-foreground">{description}</span> : null}
      </span>
      {value ? <span className="max-w-[40%] truncate text-[13px] text-muted-foreground">{value}</span> : null}
      <ChevronRight className="size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
    </Link>
  );
}

/** For forms that are saved as a whole: only there while something waits. */
export function SettingsSaveBar({ dirty, busy, error, onReset, label = "Save changes" }: { dirty: boolean; busy: boolean; error?: string | null; onReset: () => void; label?: string }) {
  React.useEffect(() => {
    if (!dirty) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);
  if (!dirty && !error) return null;
  return (
    <div className="sticky bottom-[var(--tab-bar-h,0px)] z-10 -mx-2 mt-6 flex flex-wrap items-center justify-end gap-2 border-t bg-background px-2 py-3">
      <p role={error ? "alert" : "status"} className={cn("mr-auto text-[13px]", error ? "text-danger-700" : "text-muted-foreground")}>{error ?? "You have unsaved changes."}</p>
      <Button type="button" variant="ghost" disabled={busy} onClick={onReset}>Discard</Button>
      <Button type="submit" loading={busy}>{label}</Button>
    </div>
  );
}

const quiet = { state: "idle", message: null, again: false } as const;
/** How saving goes, for everything on the settings pages that saves by itself. */
export function SettingsStatus() {
  const { state, message, again } = React.useSyncExternalStore(subscribeSave, saveSnapshot, () => quiet);
  const [gone, setGone] = React.useState<unknown>(null);
  const now = React.useSyncExternalStore(subscribeSave, saveSnapshot, () => quiet);
  React.useEffect(() => {
    if (state !== "saved") return;
    const timer = setTimeout(() => setGone(now), 2500);
    return () => clearTimeout(timer);
  }, [state, now]);
  const shown = state !== "idle" && !(state === "saved" && gone === now);
  return (
    <div role={state === "failed" ? "alert" : "status"} aria-live={state === "failed" ? "assertive" : "polite"} className="pointer-events-none fixed inset-x-4 bottom-[calc(var(--tab-bar-h,0px)+1rem)] z-40 flex justify-center">
      {shown ? (
        <p className={cn("pointer-events-auto flex max-w-lg items-center gap-3 rounded-full border bg-popover px-4 py-2 text-[13px] shadow-md", state === "failed" ? "text-danger-700" : "text-muted-foreground")}>
          {state === "saving" ? "Saving…" : state === "saved" ? "Saved" : `Not saved. ${message ?? ""}`}
          {state === "failed" && again ? <Button type="button" size="sm" variant="outline" onClick={retrySave}>Try again</Button> : null}
          {state === "failed" && !again ? <Button type="button" size="sm" variant="ghost" onClick={() => reportSave("idle")}>Close</Button> : null}
        </p>
      ) : null}
    </div>
  );
}

type Answer = { ok: true } | { ok: false; message: string };
/**
 * A value of the server's that changes at once and is taken back when saving
 * fails, so the page never shows something that isn't stored.
 */
export function useServerValue<T extends object>(initial: T, save: (change: Partial<T>) => Promise<Answer>): [T, (change: Partial<T>) => Promise<boolean>] {
  const [value, setValue] = React.useState(initial);
  const latest = React.useRef(initial);
  const change = React.useCallback(async (next: Partial<T>) => {
    const before = Object.fromEntries(Object.keys(next).map((key) => [key, latest.current[key as keyof T]])) as Partial<T>;
    const put = (part: Partial<T>) => {
      latest.current = { ...latest.current, ...part };
      setValue(latest.current);
    };
    put(next);
    reportSave("saving");
    const result = await save(next).catch((): Answer => ({ ok: false, message: "Check your connection and try again." }));
    if (!result.ok) put(before);
    reportSave(result.ok ? "saved" : "failed", result.ok ? null : result.message);
    return result.ok;
  }, [save]);
  return [value, change];
}

/** Why somebody sees a page without being able to change it. */
export function SettingsPermissionNotice({ children }: { children: React.ReactNode }) {
  return <p role="note" className="flex items-start gap-2.5 rounded-lg bg-surface px-3.5 py-3 text-[13px] leading-5 text-muted-foreground"><Lock className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span>{children}</span></p>;
}

export type ConnectionState = "connected" | "attention" | "available" | "unavailable";
/** A service that is, or could be, connected: who, what for, how it goes, and how to end it. */
export function IntegrationConnectionCard({ name, account, state, detail, permissions, synced, actions }: { name: string; account?: string | null; state: ConnectionState; detail?: React.ReactNode; permissions?: string[]; synced?: React.ReactNode; actions?: React.ReactNode }) {
  const label = { connected: "Connected", attention: "Needs attention", available: null, unavailable: "Not available" }[state];
  return (
    <li className="border-b py-4 last:border-b-0">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex flex-wrap items-center gap-2 text-body font-medium text-foreground">{name}{label ? <Badge variant={state === "connected" ? "success" : state === "attention" ? "warning" : undefined}>{label}</Badge> : null}</p>
          {account ? <p className="mt-0.5 break-all text-[13px] text-foreground">{account}</p> : null}
          {detail ? <p className="mt-0.5 max-w-lg text-[13px] leading-5 text-muted-foreground">{detail}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
      </div>
      {permissions?.length || synced ? (
        <dl className="mt-2.5 grid gap-x-8 gap-y-1 text-[13px] leading-5 sm:grid-cols-[auto_1fr]">
          {permissions?.length ? <><dt className="text-muted-foreground">Allowed to</dt><dd className="text-foreground">{permissions.join(". ")}.</dd></> : null}
          {synced ? <><dt className="text-muted-foreground">Kept in MeetingOS</dt><dd className="text-foreground">{synced}</dd></> : null}
        </dl>
      ) : null}
    </li>
  );
}
