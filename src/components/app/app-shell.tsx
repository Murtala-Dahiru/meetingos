"use client";

import * as React from "react";
import { CommandMenu } from "@/components/app/command-menu";
import { CopilotPanel } from "@/components/intelligence/copilot-panel";
import { MobileNav } from "@/components/app/mobile-nav";
import { Sidebar } from "@/components/app/sidebar";
import { Topbar } from "@/components/app/topbar";
import { useLocalState } from "@/lib/use-local-state";

/**
 * The authenticated application shell: persistent sidebar (collapsible,
 * compact on tablet, drawer on mobile), topbar with global search, and the
 * ⌘K command palette wired app-wide.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const [collapsedByUser, setCollapsedByUser] = useLocalState(
    "meetingos:sidebar-collapsed",
    false,
  );
  const [isTablet, setIsTablet] = React.useState(false);
  const [mobileOpen, setMobileOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);

  // Tablet viewports always render the compact rail.
  React.useEffect(() => {
    const query = window.matchMedia("(min-width: 768px) and (max-width: 1023px)");
    const update = () => setIsTablet(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  // Global ⌘K / Ctrl+K toggles the command palette.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const collapsed = isTablet || collapsedByUser;

  return (
    <div className="flex min-h-svh bg-surface">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-lg focus:bg-brand-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white"
      >
        Skip to content
      </a>

      <Sidebar
        collapsed={collapsed}
        isTablet={isTablet}
        onToggleCollapse={() => setCollapsedByUser((current) => !current)}
        onOpenCommand={() => setCommandOpen(true)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          onOpenMobileNav={() => setMobileOpen(true)}
          onOpenCommand={() => setCommandOpen(true)}
        />
        <main id="main-content" className="flex-1">
          {children}
        </main>
      </div>

      <MobileNav open={mobileOpen} onOpenChange={setMobileOpen} />
      <CommandMenu open={commandOpen} onOpenChange={setCommandOpen} />
      <CopilotPanel />
    </div>
  );
}
