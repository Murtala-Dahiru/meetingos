"use client";

import * as React from "react";
import Link from "next/link";
import {
  AlarmClockOff,
  ArrowRight,
  CalendarClock,
  Check,
  ExternalLink,
  Inbox as InboxIcon,
  ListChecks,
  Play,
  ThumbsUp,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { PriorityCategory, PriorityItem } from "@/lib/server/home/priorities";
import type { PriorityFilter } from "@/lib/preferences";

/**
 * My Priorities — every commitment the user owes, aggregated from canonical
 * sources (meeting actions, follow-ups, approvals). Mutations go through
 * /api/home/priorities/[key], which routes to the canonical writer; updates
 * are optimistic with rollback on failure.
 */

const CATEGORY_TABS: { id: PriorityFilter; label: string }[] = [
  { id: "overdue", label: "Overdue" },
  { id: "today", label: "Today" },
  { id: "upcoming", label: "Upcoming" },
  { id: "waiting", label: "Waiting" },
  { id: "completed", label: "Completed" },
];

const PRIORITY_DOT: Record<string, string> = {
  urgent: "bg-destructive-500",
  high: "bg-warning-500",
  normal: "bg-border-strong",
  low: "bg-border",
};

function dueLabel(dueAt: string | null, timeZone: string, category: PriorityCategory): string {
  if (!dueAt) return "No due date";
  const date = new Date(dueAt);
  const sameDay = new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium" }).format(date) ===
    new Intl.DateTimeFormat("en-US", { timeZone, dateStyle: "medium" }).format(new Date());
  const time = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(date);
  if (category === "completed") return `Done · ${time}`;
  if (sameDay) return `Today ${time}`;
  return `${new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric" }).format(date)} · ${time}`;
}

export function PrioritiesPanel({
  items,
  counts,
  timeZone,
  defaultFilter,
  onFilterChange,
  onChanged,
  onStartFocus,
}: {
  items: PriorityItem[];
  counts: Record<PriorityCategory, number>;
  timeZone: string;
  defaultFilter: PriorityFilter;
  onFilterChange: (filter: PriorityFilter) => void;
  onChanged: () => void;
  onStartFocus: (item: PriorityItem) => void;
}) {
  const [optimistic, setOptimistic] = React.useState<Record<string, "done" | "busy">>({});
  const [error, setError] = React.useState<string | null>(null);
  const [rescheduling, setRescheduling] = React.useState<string | null>(null);
  const [rescheduleValue, setRescheduleValue] = React.useState("");

  const visible = items.filter((item) => item.category === defaultFilter && !optimistic[item.key]);

  const mutate = async (item: PriorityItem, action: string, extra: Record<string, unknown> = {}) => {
    setError(null);
    setOptimistic((current) => ({ ...current, [item.key]: "busy" }));
    const previous = optimistic[item.key];
    try {
      const response = await fetch(`/api/home/priorities/${encodeURIComponent(item.key)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...extra }),
      });
      const data = await response.json();
      if (!data.ok) {
        setError(data.message ?? "Could not update — the record may have changed.");
        setOptimistic((current) => {
          const next = { ...current };
          if (previous) next[item.key] = previous;
          else delete next[item.key];
          return next;
        });
        return false;
      }
      setOptimistic((current) => {
        const next = { ...current };
        if (action === "complete" || action === "dismiss") next[item.key] = "done";
        else delete next[item.key];
        return next;
      });
      onChanged();
      return true;
    } catch {
      setError("The request was interrupted. Please try again.");
      setOptimistic((current) => {
        const next = { ...current };
        if (previous) next[item.key] = previous;
        else delete next[item.key];
        return next;
      });
      return false;
    }
  };

  const submitReschedule = async (item: PriorityItem) => {
    if (!rescheduleValue) return;
    const ok = await mutate(item, "reschedule", { dueAt: new Date(`${rescheduleValue}:00`).toISOString() });
    if (ok) {
      setRescheduling(null);
      setRescheduleValue("");
    }
  };

  return (
    <Card id="priorities">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle>My priorities</CardTitle>
        <Link href="/inbox?view=follow-ups" className="inline-flex items-center gap-1 text-xs font-medium text-subtle-foreground underline-offset-4 hover:text-brand-700 hover:underline">
          All follow-ups
          <ArrowRight className="size-3" aria-hidden="true" />
        </Link>
      </CardHeader>
      <CardContent>
        <div className="-mx-1 flex gap-1 overflow-x-auto pb-1" role="tablist" aria-label="Priority categories">
          {CATEGORY_TABS.map((tab) => {
            const count = counts[tab.id] ?? 0;
            const active = defaultFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => onFilterChange(tab.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                  active ? "bg-brand-600 text-white shadow-xs" : "text-muted-foreground hover:bg-surface hover:text-foreground",
                  tab.id === "overdue" && count > 0 && !active && "text-destructive-600",
                )}
              >
                {tab.label}
                <span
                  className={cn(
                    "rounded-full px-1.5 text-[11px] tabular-nums",
                    active ? "bg-white/20" : "bg-surface text-subtle-foreground",
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {error ? (
          <p className="mt-3 rounded-lg border border-warning-200 bg-warning-50 px-3 py-2 text-xs text-warning-700">{error}</p>
        ) : null}

        <ul className="mt-3 space-y-1.5">
          {visible.map((item) => {
            const busy = optimistic[item.key] === "busy";
            const isApproval = item.sourceType === "approval";
            return (
              <li
                key={item.key}
                className={cn(
                  "group rounded-xl border bg-background px-3 py-2.5 transition-colors",
                  item.category === "overdue" ? "border-warning-200 bg-warning-50/30" : "hover:border-brand-200",
                  busy && "opacity-50",
                )}
              >
                <div className="flex items-start gap-2.5">
                  {item.status !== "done" && item.status !== "completed" ? (
                    <button
                      type="button"
                      aria-label={item.canComplete ? `Complete: ${item.title}` : `Open: ${item.title}`}
                      disabled={busy}
                      onClick={() => {
                        if (isApproval) return;
                        if (item.sourceType === "meeting-action" && (item.status === "proposed" || item.status === "assigned")) {
                          void mutate(item, "accept");
                        } else if (item.canComplete) {
                          void mutate(item, "complete");
                        } else {
                          window.location.href = item.href;
                        }
                      }}
                      className={cn(
                        "mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full border transition-colors",
                        item.category === "overdue"
                          ? "border-warning-400 text-warning-600 hover:bg-warning-100"
                          : "border-border-strong text-muted-foreground hover:border-brand-400 hover:bg-brand-50 hover:text-brand-600",
                      )}
                    >
                      {item.sourceType === "meeting-action" && (item.status === "proposed" || item.status === "assigned") ? (
                        <ThumbsUp className="size-2.5" aria-hidden="true" />
                      ) : (
                        <Check className="size-2.5" aria-hidden="true" />
                      )}
                    </button>
                  ) : (
                    <span className="mt-0.5 flex size-4.5 shrink-0 items-center justify-center rounded-full border border-success-300 bg-success-50 text-success-600">
                      <Check className="size-2.5" aria-hidden="true" />
                    </span>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={item.href}
                        className="min-w-0 truncate text-sm font-medium text-foreground underline-offset-4 hover:text-brand-700 hover:underline"
                      >
                        {item.title}
                      </Link>
                      <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
                        <span className={cn("size-2 rounded-full", PRIORITY_DOT[item.priority] ?? PRIORITY_DOT.normal)} aria-label={`${item.priority} priority`} />
                        <span
                          className={cn(
                            "text-[11px] font-medium tabular-nums",
                            item.category === "overdue" ? "text-warning-700" : "text-subtle-foreground",
                          )}
                        >
                          {isApproval ? "Awaiting your sign-off" : dueLabel(item.dueAt, timeZone, item.category)}
                        </span>
                      </span>
                    </div>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-subtle-foreground">
                      {item.sourceType === "follow-up" ? <InboxIcon className="size-3" aria-hidden="true" /> : <ListChecks className="size-3" aria-hidden="true" />}
                      <span className="truncate">{item.sourceLabel}</span>
                      {item.ownerName && item.ownerName !== "You" ? <span className="truncate">· {item.ownerName}</span> : null}
                      {item.status === "blocked" ? <Badge variant="outline" className="h-4 px-1.5 text-[10px]">Blocked</Badge> : null}
                    </p>

                    {rescheduling === item.key ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <input
                          type="datetime-local"
                          value={rescheduleValue}
                          onChange={(event) => setRescheduleValue(event.target.value)}
                          className="h-8 rounded-lg border bg-background px-2 text-xs text-foreground"
                          aria-label="New due date"
                        />
                        <Button size="sm" variant="primary" onClick={() => void submitReschedule(item)} disabled={!rescheduleValue}>
                          Save
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => { setRescheduling(null); setRescheduleValue(""); }}>
                          Cancel
                        </Button>
                      </div>
                    ) : (
                      <div className="mt-1.5 flex flex-wrap gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                        {isApproval ? (
                          <>
                            <Button size="sm" variant="primary" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void mutate(item, "approve")}>
                              Approve
                            </Button>
                            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void mutate(item, "reject")}>
                              Reject
                            </Button>
                          </>
                        ) : item.sourceType === "follow-up" && item.origin === "ai-suggested" ? (
                          <>
                            <Button size="sm" variant="primary" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void mutate(item, "confirm")}>
                              Confirm
                            </Button>
                            <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void mutate(item, "dismiss")}>
                              Dismiss
                            </Button>
                          </>
                        ) : (
                          <>
                            {item.status === "done" || item.status === "completed" ? (
                              item.sourceType === "meeting-action" ? (
                                <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void mutate(item, "reopen")}>
                                  Reopen
                                </Button>
                              ) : null
                            ) : (
                              <>
                                {item.canComplete && !(item.sourceType === "meeting-action" && (item.status === "proposed" || item.status === "assigned")) ? (
                                  <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void mutate(item, "complete")}>
                                    Complete
                                  </Button>
                                ) : null}
                                {item.sourceType === "follow-up" && item.origin !== "ai-suggested" ? (
                                  <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => void mutate(item, "snooze")}>
                                    Snooze
                                  </Button>
                                ) : null}
                                {item.canReschedule && item.status !== "done" ? (
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    className="h-7 px-2.5 text-xs"
                                    disabled={busy}
                                    onClick={() => {
                                      setRescheduling(item.key);
                                      setRescheduleValue(item.dueAt ? new Date(item.dueAt).toISOString().slice(0, 16) : "");
                                    }}
                                  >
                                    <CalendarClock className="size-3" aria-hidden="true" />
                                    Reschedule
                                  </Button>
                                ) : null}
                                <Button size="sm" variant="ghost" className="h-7 px-2.5 text-xs" disabled={busy} onClick={() => onStartFocus(item)}>
                                  <Play className="size-3" aria-hidden="true" />
                                  Focus
                                </Button>
                              </>
                            )}
                            <Link
                              href={item.href}
                              className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "h-7 px-2.5 text-xs")}
                            >
                              <ExternalLink className="size-3" aria-hidden="true" />
                              Open source
                            </Link>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>

        {visible.length === 0 ? (
          <EmptyState
            size="sm"
            icon={ListChecks}
            title={defaultFilter === "completed" ? "Nothing completed this week yet" : `No ${defaultFilter} commitments`}
            description={
              defaultFilter === "overdue"
                ? "You're fully caught up — nothing past due."
                : defaultFilter === "today"
                  ? "Nothing due today. Check Upcoming for what's ahead."
                  : "Commitments from meetings and your inbox appear here."
            }
          />
        ) : null}

        <p className="mt-3 flex items-center gap-1.5 text-[11px] text-subtle-foreground">
          <AlarmClockOff className="size-3" aria-hidden="true" />
          Every change updates the source record — Home keeps no separate task list.
        </p>
      </CardContent>
    </Card>
  );
}
