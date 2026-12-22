"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Bell, CalendarPlus, CheckCheck, Inbox as InboxIcon, ListChecks, ThumbsUp } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { cn } from "@/lib/utils";
import type { AttentionItem, AttentionKind } from "@/lib/server/home/attention";

/**
 * Needs attention — a ranked queue of items waiting on a response or
 * decision. Ranking is deterministic (explicit signals first); each row
 * links to its canonical source with the appropriate contextual action.
 */

const KIND_META: Record<AttentionKind, { icon: React.ComponentType<{ className?: string }>; label: string; tone: string }> = {
  approval: { icon: CheckCheck, label: "Approval", tone: "text-brand-700 bg-brand-50 border-brand-200" },
  invitation: { icon: CalendarPlus, label: "Invitation", tone: "text-brand-700 bg-brand-50 border-brand-200" },
  message: { icon: InboxIcon, label: "Message", tone: "text-foreground bg-surface border-border" },
  action: { icon: ListChecks, label: "Action", tone: "text-foreground bg-surface border-border" },
  "follow-up": { icon: InboxIcon, label: "Follow-up", tone: "text-foreground bg-surface border-border" },
  notification: { icon: Bell, label: "Notification", tone: "text-subtle-foreground bg-surface border-border" },
};

function timeHint(dueAt: string | null, timeZone: string): string | null {
  if (!dueAt) return null;
  const date = new Date(dueAt);
  const now = Date.now();
  if (date.getTime() < now - 3_600_000) {
    const hours = Math.floor((now - date.getTime()) / 3_600_000);
    return hours < 24 ? `${hours}h ago` : `${Math.floor(hours / 24)}d ago`;
  }
  return new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "2-digit" }).format(date);
}

export function AttentionPanel({ items, timeZone }: { items: AttentionItem[]; timeZone: string }) {
  return (
    <Card id="attention">
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle>Needs attention</CardTitle>
        {items.length > 0 ? <Badge variant="brand">{items.length}</Badge> : null}
      </CardHeader>
      <CardContent>
        {items.length === 0 ? (
          <EmptyState
            size="sm"
            icon={Bell}
            title="All clear"
            description="Nothing is waiting on you — messages, approvals, and invitations land here."
          />
        ) : (
          <ul className="space-y-1.5">
            {items.map((item) => {
              const meta = KIND_META[item.kind];
              const hint = timeHint(item.dueAt, timeZone);
              return (
                <li key={item.key}>
                  <Link
                    href={item.href}
                    className="group flex items-start gap-3 rounded-xl border bg-background px-3 py-2.5 transition-colors hover:border-brand-300 hover:bg-surface/50"
                  >
                    <span className={cn("mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg border", meta.tone)}>
                      <meta.icon className="size-3.5" aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="min-w-0 truncate text-sm font-medium text-foreground group-hover:text-brand-800">
                          {item.title}
                        </span>
                        {hint ? (
                          <span className="shrink-0 text-[11px] font-medium tabular-nums text-subtle-foreground">{hint}</span>
                        ) : null}
                      </span>
                      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-subtle-foreground">
                        <span className="truncate">{item.detail ?? item.sourceLabel}</span>
                        {item.kind === "action" && item.actionLabel === "Accept" ? (
                          <ThumbsUp className="size-3 shrink-0" aria-hidden="true" />
                        ) : null}
                      </span>
                    </span>
                    <span className="mt-1 inline-flex shrink-0 items-center gap-1 text-xs font-medium text-brand-700">
                      {item.actionLabel}
                      <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <p className="mt-3 text-[11px] text-subtle-foreground">
          Ranked by due date and priority signals from your records — never by guesswork.
        </p>
      </CardContent>
    </Card>
  );
}
