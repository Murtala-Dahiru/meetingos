"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarX2, Clock3, ListTodo, NotebookPen, Sparkles, X } from "lucide-react";
import { SectionTitle } from "@/components/app/page-header";
import { HomePart, rowHover, rowSpace, textLink } from "@/components/home/shared";
import type { HomeActions } from "@/components/home/use-actions";
import { useHome } from "@/components/home/use-home";
import { Button } from "@/components/ui/button";
import { useAccount } from "@/lib/account-context";
import { capital } from "@/lib/home/clock";
import type { Insight, InsightKind } from "@/lib/home/model";
import { cn } from "@/lib/utils";

/**
 * A few facts that come from putting records side by side. Each one names the
 * record it is about and opens it. With nothing to say the section is not
 * there: no filler.
 */

const SHOWN = 4;
const ICONS: Record<InsightKind, typeof Clock3> = { conflict: CalendarX2, "carry-over": ListTodo, late: Clock3, owed: Clock3, agenda: NotebookPen, suggestion: Sparkles };

export function InsightsSection({ className, actions }: { className?: string; actions: HomeActions }) {
  const { dismissed, dismiss } = useDismissed();
  return (
    <HomePart name="insights" title="Worth knowing" className={className} fallback={null}>
      {({ items }) => {
        const shown = items.filter((item) => !dismissed.includes(item.key)).slice(0, SHOWN);
        if (shown.length === 0) return null;
        return (
          <section id="worth-knowing" aria-labelledby="worth-knowing-title" className={cn("animate-fade-in", className)}>
            <SectionTitle id="worth-knowing-title" title="Worth knowing" />
            <ul className="-mx-3 pt-1">
              {shown.map((item) => (
                <Entry key={item.key} item={item} actions={actions} onDismiss={() => dismiss(item.key)} />
              ))}
            </ul>
          </section>
        );
      }}
    </HomePart>
  );
}

function Entry({ item, actions, onDismiss }: { item: Insight; actions: HomeActions; onDismiss: () => void }) {
  const { clock } = useHome();
  const Icon = ICONS[item.kind];
  const busy = item.followUpKey !== null && actions.busy.has(item.followUpKey);
  const when = !item.at ? null : item.kind === "late" || item.kind === "owed" ? `was due ${clock.day(item.at)}` : item.kind === "suggestion" ? `due ${clock.day(item.at)}` : clock.when(item.at);
  const suggestion = item.kind === "suggestion" && item.followUpKey;
  return (
    <li className={cn(rowHover, rowSpace, "group flex gap-3 transition-opacity", busy && "opacity-55")}>
      <Icon className={cn("mt-0.5 size-[18px] shrink-0", item.kind === "conflict" ? "text-warning-700" : suggestion ? "text-brand-700" : "text-muted-foreground")} strokeWidth={1.7} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-body font-medium text-foreground">{item.title}</p>
        <p className="break-words text-[13px] leading-5 text-muted-foreground">
          {suggestion ? "AI found this in a conversation. " : null}
          {item.detail}
          {when ? `${/[.!?]$/.test(item.detail) ? " " : item.detail ? ", " : ""}${/[.!?]$/.test(item.detail) || !item.detail ? capital(when) : when}` : ""}
        </p>
        <div className="flex flex-wrap items-center gap-x-3 pt-0.5 text-[13px] max-sm:[&_a]:flex max-sm:[&_a]:min-h-11 max-sm:[&_a]:items-center max-sm:[&_button]:min-h-11">
          {suggestion ? (
            <>
              <Button size="xs" variant="outline" disabled={busy} aria-label={`Add to your commitments: ${item.title}`} onClick={() => void actions.change(item.followUpKey!, "confirm")}>
                Add
              </Button>
              <Button size="xs" variant="ghost" disabled={busy} aria-label={`Dismiss: ${item.title}`} onClick={() => void actions.change(item.followUpKey!, "dismiss")}>
                Dismiss
              </Button>
            </>
          ) : null}
          <Link href={item.href} aria-label={`${item.action}: ${item.title}`} className={textLink}>
            {item.action}
          </Link>
        </div>
      </div>
      {suggestion ? null : (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={`Hide: ${item.title}`}
          className="relative flex size-6 shrink-0 items-center justify-center rounded-md text-subtle-foreground transition-colors after:absolute after:-inset-2.5 hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </li>
  );
}

/** Hidden entries, per account on this device. A new occasion has a new key. */
const LIMIT = 200;
function useDismissed() {
  const account = useAccount();
  const key = `meetingos:home-dismissed:v1:${account?.id ?? ""}`;
  const raw = React.useSyncExternalStore(
    listen,
    () => {
      try {
        return window.localStorage.getItem(key) ?? "";
      } catch {
        return "";
      }
    },
    () => "",
  );
  const dismissed = React.useMemo(() => parse(raw), [raw]);
  const dismiss = (id: string) => {
    try {
      window.localStorage.setItem(key, JSON.stringify([...dismissed, id].slice(-LIMIT)));
    } catch {
      // Without storage the entry comes back; nothing else is lost.
    }
    for (const notify of listeners) notify();
  };
  return { dismissed, dismiss };
}
const listeners = new Set<() => void>();
function listen(notify: () => void) {
  listeners.add(notify);
  window.addEventListener("storage", notify);
  return () => {
    listeners.delete(notify);
    window.removeEventListener("storage", notify);
  };
}
function parse(raw: string): string[] {
  try {
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list.filter((id): id is string => typeof id === "string") : [];
  } catch {
    return [];
  }
}
