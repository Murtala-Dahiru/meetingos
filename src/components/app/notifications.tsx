"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/**
 * Notification bell — reads the user's notifications through
 * /api/notifications (created by calendar reminders and workspace activity).
 * Read state persists; deep links carry each item to its source module.
 */

interface NotificationRow {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  href: string | null;
  readAt: string | null;
  createdAt: string;
}

const KIND_ICON: Record<string, string> = {
  calendar: "📅",
  meeting: "🤝",
  "follow-up": "📌",
  inbox: "✉️",
  sync: "🔄",
  system: "⚙️",
};

function timeAgo(iso: string): string {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1_000);
  if (seconds < 60) return "just now";
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

export function Notifications() {
  const [items, setItems] = React.useState<NotificationRow[] | null>(null);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [open, setOpen] = React.useState(false);
  const pathname = usePathname();

  const load = React.useCallback(async () => {
    try {
      const response = await fetch("/api/notifications");
      if (!response.ok) return;
      const data = await response.json();
      if (data.ok) {
        setItems(data.items);
        setUnreadCount(data.unreadCount);
      }
    } catch {
      // Keep whatever was loaded; the bell is non-critical chrome.
    }
  }, []);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load notifications after mount and navigation (async fetch)
    void load();
  }, [load, pathname]);

  const markAllRead = async () => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ all: true }),
    }).catch(() => undefined);
    void load();
  };

  const markRead = async (id: string) => {
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids: [id] }),
    }).catch(() => undefined);
    setUnreadCount((count) => Math.max(0, count - 1));
    setItems((current) =>
      current ? current.map((item) => (item.id === id ? { ...item, readAt: new Date().toISOString() } : item)) : current,
    );
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={`Notifications${unreadCount ? ` (${unreadCount} unread)` : ""}`} className="relative">
          <Bell />
          {unreadCount > 0 ? (
            <span className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full bg-brand-600 px-1 text-[10px] font-semibold leading-4 text-white">
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0">
        <div className="flex items-center justify-between border-b px-4 py-3">
          <p className="text-sm font-semibold text-foreground">Notifications</p>
          {unreadCount > 0 ? (
            <Button variant="ghost" size="sm" onClick={markAllRead} className="h-7 px-2 text-xs">
              <CheckCheck className="size-3.5" aria-hidden="true" />
              Mark all read
            </Button>
          ) : (
            <span className="text-xs text-subtle-foreground">All caught up</span>
          )}
        </div>
        <div className="max-h-96 overflow-y-auto">
          {items === null ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">Loading…</p>
          ) : items.length === 0 ? (
            <EmptyState
              size="sm"
              icon={Bell}
              title="Nothing to catch up on"
              description="Meeting reminders, invitations, and follow-up alerts will land here."
            />
          ) : (
            <ul className="divide-y">
              {items.map((item) => {
                const unread = !item.readAt;
                const content = (
                  <div className="flex items-start gap-2.5 px-4 py-3 transition-colors hover:bg-surface">
                    <span className="mt-0.5 text-sm" aria-hidden="true">
                      {KIND_ICON[item.kind] ?? "🔔"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className={cn("truncate text-sm", unread ? "font-semibold text-foreground" : "font-medium text-muted-foreground")}>
                        {item.title}
                      </p>
                      {item.body ? <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{item.body}</p> : null}
                      <p className="mt-1 text-[11px] text-subtle-foreground">{timeAgo(item.createdAt)}</p>
                    </div>
                    {item.href ? <ArrowRight className="mt-1 size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" /> : null}
                  </div>
                );
                return (
                  <li key={item.id}>
                    {item.href ? (
                      <Link href={item.href} onClick={() => void markRead(item.id)}>
                        {content}
                      </Link>
                    ) : (
                      content
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
