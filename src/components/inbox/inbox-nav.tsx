"use client";

import {
  AlarmClock,
  Archive,
  CalendarClock,
  CircleAlert,
  Flag,
  Inbox,
  ListChecks,
  MailOpen,
  PenLine,
  Plus,
  Send,
  Star,
  Tag,
  type LucideIcon,
} from "lucide-react";
import { WaitingInCommunicate } from "@/components/communicate/waiting";
import { SampleTag } from "@/components/inbox/shared";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { VIEW_LABELS, type AccountView, type InboxViewId } from "@/lib/inbox/model";

/** Views and accounts. Shown as a pane on wide screens, in a drawer below. */

const VIEWS: { id: InboxViewId; icon: LucideIcon }[] = [
  { id: "all", icon: Inbox },
  { id: "priority", icon: Flag },
  { id: "unread", icon: MailOpen },
  { id: "starred", icon: Star },
  { id: "follow-ups", icon: ListChecks },
  { id: "snoozed", icon: AlarmClock },
  { id: "drafts", icon: PenLine },
  { id: "scheduled", icon: CalendarClock },
  { id: "sent", icon: Send },
  { id: "archived", icon: Archive },
];

const itemClass = (active: boolean) =>
  cn(
    "flex h-10 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-[13px] font-medium transition-colors md:h-8",
    "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
    active ? "bg-surface-strong text-foreground" : "text-muted-foreground hover:bg-surface-strong/60 hover:text-foreground",
  );

// Counts worth acting on. For the other views the number is only noise.
const COUNTED: InboxViewId[] = ["all", "priority", "unread", "follow-ups", "drafts", "scheduled", "snoozed"];

export function InboxNav({
  view,
  counts,
  accounts,
  accountId,
  onSelectView,
  onSelectAccount,
  label,
  onSelectLabel,
  onManageAccounts,
  className,
}: {
  view: InboxViewId;
  counts: Record<InboxViewId, number>;
  accounts: AccountView[];
  accountId: string | null;
  onSelectView: (view: InboxViewId) => void;
  onSelectAccount: (accountId: string | null) => void;
  label: string | null;
  onSelectLabel: (accountId: string, label: string | null) => void;
  onManageAccounts: () => void;
  className?: string;
}) {
  // Labels belong to one mailbox: those of the chosen one, or of all with the address beside them.
  const labelled = accounts.filter((account) => account.labels.length > 0 && (!accountId || account.id === accountId));
  return (
    <nav aria-label="Inbox" className={cn("flex min-h-0 flex-col overflow-y-auto p-3", className)}>
      <ul className="space-y-0.5">
        {VIEWS.map(({ id, icon: Icon }) => {
          const active = view === id;
          return (
            <li key={id}>
              <button type="button" onClick={() => onSelectView(id)} aria-current={active ? "page" : undefined} className={itemClass(active)}>
                <Icon className={cn("size-4 shrink-0", active ? "text-brand-600" : "text-subtle-foreground")} aria-hidden="true" />
                <span className="min-w-0 flex-1 truncate">{VIEW_LABELS[id]}</span>
                {COUNTED.includes(id) && counts[id] > 0 ? (
                  <span className="text-caption tabular-nums text-subtle-foreground">{counts[id].toLocaleString("en-US")}</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>

      <WaitingInCommunicate itemClass={itemClass(false)} />

      <div className="mt-6 flex items-center justify-between pl-2.5">
        <h2 className="text-caption font-semibold text-subtle-foreground">Accounts</h2>
        <Button variant="ghost" size="icon-xs" aria-label="Connect or manage accounts" onClick={onManageAccounts}>
          <Plus aria-hidden="true" />
        </Button>
      </div>
      <ul className="mt-1 space-y-0.5">
        {accounts.map((account) => {
          const active = accountId === account.id;
          const broken = account.status === "error" || account.status === "needs-reconnect";
          return (
            <li key={account.id}>
              <button
                type="button"
                onClick={() => onSelectAccount(active ? null : account.id)}
                aria-pressed={active}
                title={account.emailAddress}
                className={itemClass(active)}
              >
                <Avatar name={account.emailAddress} size="xs" className="size-5 text-[9px]" />
                <span className="min-w-0 flex-1 truncate">{account.isDevelopment ? "Development" : account.emailAddress}</span>
                {account.isDevelopment ? <SampleTag /> : null}
                {broken ? (
                  <CircleAlert className="size-4 shrink-0 text-danger-700" aria-label="Needs attention" />
                ) : account.unreadCount > 0 ? (
                  <span className="text-caption tabular-nums text-subtle-foreground">{account.unreadCount}</span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>

      {labelled.map((account) => (
        <section key={account.id} aria-label={`Labels of ${account.emailAddress}`} className="mt-6">
          <h2 className="truncate pl-2.5 text-caption font-semibold text-subtle-foreground">
            {account.provider === "outlook" ? "Categories" : "Labels"}
            {labelled.length > 1 ? <span className="font-normal"> · {account.emailAddress}</span> : null}
          </h2>
          <ul className="mt-1 space-y-0.5">
            {account.labels.map((item) => {
              const active = accountId === account.id && label === item.id;
              return (
                <li key={item.id}>
                  <button type="button" aria-pressed={active} title={item.name} onClick={() => onSelectLabel(account.id, active ? null : item.id)} className={itemClass(active)}>
                    <Tag className={cn("size-4 shrink-0", active ? "text-brand-600" : "text-subtle-foreground")} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </nav>
  );
}
