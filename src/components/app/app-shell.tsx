"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { AppRail } from "@/components/app/app-rail";
import { CommandMenu } from "@/components/app/command-menu";
import { MobileNav } from "@/components/app/mobile-nav";
import { MobileTabBar, hidesMobileTabBar } from "@/components/app/mobile-tab-bar";
import { NotificationsProvider } from "@/components/app/notifications";
import { Topbar } from "@/components/app/topbar";
import { ShellFactsProvider } from "@/components/app/up-next";
import { CallProvider } from "@/components/communicate/call-layer";
import { ChatProvider } from "@/components/communicate/chat-provider";
import { MeetingProvider } from "@/components/meetings/meeting-layer";
import { CopilotPanel } from "@/components/intelligence/copilot-panel";
import { useAccount } from "@/lib/account-context";
import { isJoinPath } from "@/lib/meetings/join";
import { cn } from "@/lib/utils";

/**
 * The authenticated application frame.
 *
 *   ┌──────────────── title bar (48px, chrome) ────────────────┐
 *   │ rail │ ╭──────────── content sheet ─────────────────────╮ │
 *   │ 80px │ │ page                                            │ │
 *
 * The frame (title bar + rail) shares one quiet "chrome" tone; every page sits
 * on a raised content sheet. On mobile the rail becomes a bottom tab bar.
 * Ctrl/⌘K opens the command palette everywhere.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const pathname = usePathname();
  const tabBar = !hidesMobileTabBar(pathname);
  // The meeting room is immersive: no frame, no rail, no tab bar.
  const immersive = isJoinPath(pathname);
  const signedIn = useAccount() !== null;

  // Global ⌘K / Ctrl+K toggles the command palette. A guest in a meeting has nowhere to go with it.
  React.useEffect(() => {
    if (!signedIn) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [signedIn]);

  return (
    <ChatProvider enabled={signedIn}>
    <CallProvider>
    <MeetingProvider>
    <NotificationsProvider enabled={signedIn}>
    <ShellFactsProvider enabled={signedIn && !immersive}>
    <div data-app-page className="flex min-h-svh flex-col bg-chrome">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-2 focus:z-50 focus:rounded-lg focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-ink-foreground"
      >
        Skip to content
      </a>

      {immersive ? null : <Topbar onOpenCommand={() => setCommandOpen(true)} />}

      <div className="flex min-w-0 flex-1">
        {immersive ? null : <AppRail />}
        <main
          id="main-content"
          style={{ ["--chrome-h" as string]: immersive ? "0px" : "calc(3rem + 1px)" }}
          className={cn(
            "min-w-0 flex-1 bg-background",
            !immersive && "md:rounded-tl-xl md:border-l md:border-t md:border-border",
            tabBar && !immersive && "pb-[calc(3.5rem+env(safe-area-inset-bottom))] md:pb-0",
          )}
        >
          {children}
        </main>
      </div>

      <MobileNav open={mobileOpen} onOpenChange={setMobileOpen} />
      {immersive ? null : <MobileTabBar onOpenMore={() => setMobileOpen(true)} />}
      <CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
      <CopilotPanel />
    </div>
    </ShellFactsProvider>
    </NotificationsProvider>
    </MeetingProvider>
    </CallProvider>
    </ChatProvider>
  );
}
