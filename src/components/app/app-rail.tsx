"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Settings, type LucideIcon } from "lucide-react";
import { useShellFacts } from "@/components/app/up-next";
import { useChat } from "@/components/communicate/chat-provider";
import { modules } from "@/lib/config";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * The module rail — MeetingOS's primary navigation. A fixed 80px column of
 * labelled destinations (icon over a short label), the composition of a
 * desktop communication app rather than a web dashboard sidebar. It never
 * collapses or changes width, so the content sheet's left edge is stable on
 * every page; module-level navigation (folders, settings sections) lives in
 * the page's own secondary pane.
 */
export function AppRail() {
  const { unread } = useShellFacts();
  const chats = useChat((chat) => chat.badge.unread);
  return (
    <nav
      aria-label="Primary"
      className="sticky top-12 hidden h-[calc(100svh-3rem)] w-20 shrink-0 flex-col items-center gap-1 bg-chrome pb-3 pt-2 md:flex"
    >
      {modules.map((module) => (
        <RailItem key={module.id} href={module.href} icon={module.icon} label={module.name} count={module.id === "inbox" ? unread : module.id === "communicate" ? chats : 0} />
      ))}
      <div className="mt-auto">
        <RailItem href={routes.settings.root} icon={Settings} label="Settings" />
      </div>
    </nav>
  );
}

function RailItem({ href, icon: Icon, label, count = 0 }: { href: string; icon: LucideIcon; label: string; count?: number }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/rail relative flex w-[72px] flex-col items-center gap-[5px] rounded-lg pb-2 pt-1.5 text-[11px] leading-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
        active ? "font-semibold text-foreground" : "font-medium text-muted-foreground hover:text-foreground",
      )}
    >
      {active ? <span aria-hidden="true" className="absolute -left-1 top-2.5 h-5 w-[3px] rounded-r-full bg-brand-600" /> : null}
      <span
        className={cn(
          "relative flex h-8 w-12 items-center justify-center rounded-lg transition-[background-color,box-shadow] duration-150",
          active ? "bg-background text-brand-600 shadow-sm ring-1 ring-border dark:text-brand-700" : "group-hover/rail:bg-chrome-hover",
        )}
      >
        <Icon className="size-5" strokeWidth={active ? 2 : 1.7} aria-hidden="true" />
        {count > 0 ? (
          <span className="absolute -right-0.5 -top-1 min-w-[18px] rounded-full bg-brand-600 px-1 text-center text-[10.5px] font-semibold leading-[18px] tabular-nums text-white ring-2 ring-chrome">
            {count > 99 ? "99+" : count}
            <span className="sr-only"> unread</span>
          </span>
        ) : null}
      </span>
      {label}
    </Link>
  );
}
