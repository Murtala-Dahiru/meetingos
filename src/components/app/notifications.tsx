"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, AtSign, Bell, Calendar, CheckCheck, Flag, Mail, MessageSquare, MessagesSquare, Phone, RefreshCw, Settings, ShieldCheck, UserPlus, Video, type LucideIcon } from "lucide-react";
import { useChatClient } from "@/components/communicate/chat-provider";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { ping } from "@/lib/communicate/sounds";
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

const KIND_ICON: Record<string, LucideIcon> = {
  calendar: Calendar,
  meeting: Video,
  "follow-up": Flag,
  inbox: Mail,
  sync: RefreshCw,
  system: Settings,
  security: ShieldCheck,
  message: MessageSquare,
  announcement: MessageSquare,
  mention: AtSign,
  thread: MessagesSquare,
  call: Phone,
  invitation: UserPlus,
  connection: UserPlus,
};

/** From Communicate. A call has its own ringing. */
const CHAT_KINDS = ["message", "announcement", "mention", "thread", "invitation"];

const POLL_MS = 60_000;

function timeAgo(iso: string): string {
  const seconds = Math.floor((Date.now() - new Date(iso).getTime()) / 1_000);
  if (seconds < 60) return "just now";
  if (seconds < 3_600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3_600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

interface NotificationsState {
  items: NotificationRow[] | null;
  unreadCount: number;
  markRead: (id: string) => Promise<void>;
  markAllRead: () => Promise<void>;
}
const NotificationsContext = React.createContext<NotificationsState | null>(null);

/** One poll and one set of reminder toasts, however many bells are on screen. */
export function NotificationsProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [items, setItems] = React.useState<NotificationRow[] | null>(null);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const pathname = usePathname();
  const { toast } = useToast();
  const chat = useChatClient();
  /** When each entry last changed: new messages move an existing entry up. */
  const known = React.useRef<Map<string, string> | null>(null);

  const load = React.useCallback(async () => {
    if (!enabled) return;
    try {
      const response = await fetch("/api/notifications");
      if (!response.ok) return;
      const data = await response.json();
      if (data.ok) {
        const rows = data.items as NotificationRow[];
        // Reminders that arrive while the app is open are worth interrupting for.
        const arrived = known.current ? rows.filter((row) => row.kind === "calendar" && !row.readAt && !known.current!.has(row.id)) : [];
        const chatted = known.current ? rows.filter((row) => CHAT_KINDS.includes(row.kind) && !row.readAt && known.current!.get(row.id) !== row.createdAt) : [];
        // Not for the conversation that is open in front of the person.
        const looking = document.visibilityState === "visible" && document.hasFocus() ? window.location.pathname : null;
        if (chat.get().sound && chatted.some((row) => row.href?.split("?")[0] !== looking)) ping();
        known.current = new Map(rows.map((row) => [row.id, row.createdAt]));
        for (const row of arrived.slice(0, 2)) toast({ title: row.title, description: row.body ?? undefined, variant: "info" });
        setItems(data.items);
        setUnreadCount(data.unreadCount);
      }
    } catch {
      // Keep whatever was loaded; the bell is non-critical chrome.
    }
  }, [chat, enabled, toast]);

  React.useEffect(() => chat.onEvent((event) => event.k === "notify" && void load()), [chat, load]);

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load notifications after mount and navigation (async fetch)
    void load();
  }, [load, pathname]);

  React.useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") void load();
    };
    const timer = window.setInterval(refresh, POLL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [load]);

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
    <NotificationsContext.Provider value={{ items, unreadCount, markRead, markAllRead }}>{children}</NotificationsContext.Provider>
  );
}

export function Notifications() {
  const state = React.useContext(NotificationsContext);
  const [open, setOpen] = React.useState(false);
  if (!state) return null;
  const { items, unreadCount, markRead, markAllRead } = state;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Notifications${unreadCount ? ` (${unreadCount} unread)` : ""}`}
          className="relative"
        >
          <Bell />
          {unreadCount > 0 ? (
            <span
              className="absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-4 bg-brand-600 text-white"
            >
              {unreadCount > 9 ? "9+" : unreadCount}
            </span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={8} className="w-96 max-w-[calc(100vw-1rem)] p-0">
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
                const Icon = KIND_ICON[item.kind] ?? Bell;
                const content = (
                  <div className="flex items-start gap-2.5 px-4 py-3 transition-colors hover:bg-surface">
                    <Icon className={cn("mt-0.5 size-4 shrink-0", unread ? "text-brand-600" : "text-subtle-foreground")} aria-hidden="true" />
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
