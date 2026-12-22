"use client";

import { FlaskConical, Plus, Inbox as InboxIcon, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StatusIndicator } from "@/components/ui/status-indicator";
import { cn } from "@/lib/utils";
import { getInitials } from "@/lib/utils";
import {
  VIEW_LABELS,
  type AccountView,
  type InboxViewId,
} from "@/lib/inbox/model";
import type { InboxSearchState } from "@/components/inbox/inbox-workspace";

/**
 * Area B — inbox navigation: views with counts, connected accounts, and the
 * connect entry point. Collapses away below `md` (the toolbar takes over with
 * a dropdown).
 */

const VIEW_ICONS: Partial<Record<InboxViewId, React.ReactNode>> = {
  priority: <Star className="size-3.5" aria-hidden="true" />,
};

export function InboxNav({
  view,
  counts,
  accounts,
  searchState,
  onSelectView,
  onSelectAccount,
  onOpenConnect,
  className,
}: {
  view: InboxViewId;
  counts: Record<InboxViewId, number>;
  accounts: AccountView[];
  searchState: InboxSearchState;
  onSelectView: (view: InboxViewId) => void;
  onSelectAccount: (accountId: string) => void;
  onOpenConnect: () => void;
  className?: string;
}) {
  const viewOrder: InboxViewId[] = [
    "all",
    "priority",
    "unread",
    "starred",
    "drafts",
    "sent",
    "scheduled",
    "snoozed",
    "archived",
    "follow-ups",
  ];

  return (
    <nav aria-label="Inbox views" className={cn("flex-col border-r border-border bg-surface-strong/50", className)}>
      <div className="min-h-0 flex-1 overflow-y-auto px-2.5 py-3">
        <p className="px-2 pb-1.5 text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">
          Views
        </p>
        <ul className="space-y-0.5">
          {viewOrder.map((id) => {
            const count = counts[id] ?? 0;
            const isActive = view === id;
            return (
              <li key={id}>
                <button
                  type="button"
                  onClick={() => onSelectView(id)}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-[13px] transition-colors",
                    isActive
                      ? "bg-background font-medium text-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-background/70 hover:text-foreground",
                  )}
                >
                  {VIEW_ICONS[id] ?? <InboxIcon className="size-3.5 shrink-0 opacity-0" aria-hidden="true" />}
                  <span className="truncate">{VIEW_LABELS[id]}</span>
                  {count > 0 ? (
                    <span
                      className={cn(
                        "ml-auto rounded-full px-1.5 py-px text-2xs font-medium tabular-nums",
                        id === "unread" || id === "priority"
                          ? "bg-brand-100 text-brand-700"
                          : "bg-surface-strong text-muted-foreground",
                      )}
                    >
                      {count}
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>

        <p className="px-2 pb-1.5 pt-5 text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">
          Connected accounts
        </p>
        <ul className="space-y-0.5">
          {accounts.map((account) => {
            const isActive = searchState.accountId === account.id;
            const isError = account.status === "error";
            return (
              <li key={account.id}>
                <button
                  type="button"
                  onClick={() => onSelectAccount(account.id)}
                  aria-pressed={isActive}
                  title={account.displayName}
                  className={cn(
                    "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] transition-colors",
                    isActive
                      ? "bg-background font-medium text-foreground shadow-xs"
                      : "text-muted-foreground hover:bg-background/70 hover:text-foreground",
                  )}
                >
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[9px] font-semibold uppercase text-white">
                    {getInitials(account.displayName).slice(0, 1) || "A"}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{account.displayName}</span>
                  {isError ? (
                    <StatusIndicator status="danger" pulse label="" className="scale-75" />
                  ) : account.unreadCount > 0 ? (
                    <span className="rounded-full bg-brand-100 px-1.5 py-px text-2xs font-medium tabular-nums text-brand-700">
                      {account.unreadCount}
                    </span>
                  ) : null}
                  {account.isDevelopment ? (
                    <span className="rounded border border-warning-200 bg-warning-50 px-1 py-px text-[9px] font-semibold uppercase tracking-wide text-warning-700">
                      Dev
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="px-1 pt-3">
          <Button variant="ghost" size="sm" className="w-full justify-start text-muted-foreground" onClick={onOpenConnect}>
            <Plus aria-hidden="true" />
            Connect account
          </Button>
        </div>
      </div>

      <div className="border-t border-border px-3 py-2.5">
        <p className="flex items-center gap-1.5 text-2xs leading-relaxed text-subtle-foreground">
          <FlaskConical className="size-3 shrink-0" aria-hidden="true" />
          Sample data appears with a Dev label — never as a live account.
        </p>
      </div>
    </nav>
  );
}
