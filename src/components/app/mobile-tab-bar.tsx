"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { MoreHorizontal } from "lucide-react";
import { useChat } from "@/components/communicate/chat-provider";
import { isChatView } from "@/lib/communicate/model";
import { modules } from "@/lib/config";
import { isJoinPath } from "@/lib/meetings/join";
import { cn } from "@/lib/utils";

/** The most-used modules get a thumb-reachable tab; the rest live in "More". */
const TAB_IDS = ["home", "inbox", "communicate", "calendar", "meetings"];

/** Routes that need the whole screen: the live meeting room, and an open conversation with its text field. */
export function hidesMobileTabBar(pathname: string) {
  const conversation = /^\/communicate\/([^/]+)/.exec(pathname)?.[1];
  return isJoinPath(pathname) || (conversation !== undefined && !isChatView(conversation));
}

/**
 * Mobile bottom navigation (< md). Respects the home-indicator safe area and
 * hides itself inside a live meeting.
 */
export function MobileTabBar({ onOpenMore }: { onOpenMore: () => void }) {
  const pathname = usePathname();
  const chats = useChat((chat) => chat.badge.unread);
  if (hidesMobileTabBar(pathname)) return null;
  const tabs = modules.filter((module) => TAB_IDS.includes(module.id));
  const onMore = !tabs.some((tab) => pathname === tab.href || pathname.startsWith(`${tab.href}/`));

  return (
    <nav
      data-call-avoid="bottom"
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-30 border-t bg-background/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl md:hidden"
    >
      <ul className="mx-auto grid h-14 max-w-md grid-cols-6">
        {tabs.map((tab) => {
          const active = pathname === tab.href || pathname.startsWith(`${tab.href}/`);
          return (
            <li key={tab.id}>
              <Link
                href={tab.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-full flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60",
                  active ? "text-foreground" : "text-subtle-foreground",
                )}
              >
                <span className="relative">
                  <tab.icon
                    className={cn("size-5", active && "text-brand-600")}
                    strokeWidth={active ? 2.1 : 1.8}
                    aria-hidden="true"
                  />
                  {tab.id === "communicate" && chats > 0 ? (
                    <span className="absolute -right-2.5 -top-1.5 min-w-4 rounded-full bg-brand-600 px-1 text-center text-[10px] font-semibold leading-4 tabular-nums text-white">
                      {chats > 99 ? "99+" : chats}
                      <span className="sr-only"> unread</span>
                    </span>
                  ) : null}
                </span>
                {tab.name}
              </Link>
            </li>
          );
        })}
        <li>
          <button
            type="button"
            onClick={onOpenMore}
            className={cn(
              "flex h-full w-full flex-col items-center justify-center gap-1 text-[10px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60",
              onMore ? "text-foreground" : "text-subtle-foreground",
            )}
          >
            <MoreHorizontal className="size-5" strokeWidth={1.8} aria-hidden="true" />
            More
          </button>
        </li>
      </ul>
    </nav>
  );
}
