"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Search, Sparkles } from "lucide-react";
import { DemoModeBadge } from "@/components/app/demo-mode-badge";
import { Notifications } from "@/components/app/notifications";
import { QuickCreate } from "@/components/app/quick-create";
import { UpNext } from "@/components/app/up-next";
import { UserMenu } from "@/components/app/user-menu";
import { WorkspaceSwitcher } from "@/components/app/workspace-switcher";
import { COPILOT_OPEN_EVENT, copilotAvailable } from "@/components/intelligence/copilot-panel";
import { LogoMark } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Tooltip } from "@/components/ui/tooltip";
import { routes } from "@/lib/routes";

/**
 * The application title bar (48px), part of the frame rather than the page:
 * brand + workspace on the left, one global search field in the centre (the
 * way desktop communication suites place it), and the global actions on the
 * right — Ask, notifications, create, account. Pages own their titles; the
 * bar never repeats them.
 */
export function Topbar({
  onOpenCommand,
}: {
  onOpenMobileNav?: () => void;
  onOpenCommand: () => void;
}) {
  const pathname = usePathname();
  const canAsk = copilotAvailable(pathname);

  return (
    <header data-call-avoid="top" className="sticky top-0 z-30 grid h-12 shrink-0 grid-cols-[1fr_auto] items-center gap-2 bg-chrome px-2 md:grid-cols-[auto_minmax(0,1fr)_auto] lg:grid-cols-[minmax(0,1fr)_minmax(0,480px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,1fr)_minmax(0,440px)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,1fr)_minmax(0,560px)_minmax(0,1fr)] md:px-3">
      <div className="flex min-w-0 items-center gap-1">
        <Link
          href={routes.app.home}
          aria-label="MeetingOS — go to Home"
          className="flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors hover:bg-chrome-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 md:w-[64px]"
        >
          <LogoMark className="size-[22px]" />
        </Link>
        <span className="mx-1 hidden h-4 w-px bg-border-strong md:block" aria-hidden="true" />
        <WorkspaceSwitcher collapsed={false} variant="titlebar" />
        <UpNext />
      </div>

      {/* Global search — opens the command palette */}
      <button
        type="button"
        onClick={onOpenCommand}
        aria-label="Search people, meetings, messages and commands"
        aria-keyshortcuts="Control+K Meta+K"
        className="hidden h-8 w-full items-center gap-2.5 rounded-lg bg-background px-3 text-[13px] text-subtle-foreground shadow-xs ring-1 ring-border transition-shadow hover:ring-border-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 md:flex"
      >
        <Search className="size-4 shrink-0" strokeWidth={1.8} aria-hidden="true" />
        <span className="flex-1 truncate text-left">Search people, meetings, messages and commands</span>
        <Kbd aria-hidden="true" className="hidden lg:inline-flex">Ctrl K</Kbd>
      </button>

      <div className="flex items-center justify-end gap-1">
        <Button
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          aria-label="Search"
          onClick={onOpenCommand}
        >
          <Search />
        </Button>
        <DemoModeBadge />
        {canAsk ? (
          <Tooltip content="Ask about this page (Ctrl .)">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.dispatchEvent(new Event(COPILOT_OPEN_EVENT))}
              className="gap-1.5 px-2.5 text-foreground hover:bg-chrome-hover"
              aria-label="Ask"
              aria-keyshortcuts="Control+Period Meta+Period"
            >
              <Sparkles className="text-brand-600" aria-hidden="true" />
              <span className="hidden lg:inline">Ask</span>
            </Button>
          </Tooltip>
        ) : null}
        <Notifications />
        <QuickCreate />
        <div className="ml-1">
          <UserMenu compact />
        </div>
      </div>
    </header>
  );
}
