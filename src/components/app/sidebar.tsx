"use client";

import Link from "next/link";
import { PanelLeftClose, PanelLeftOpen, Search } from "lucide-react";
import { NavItem } from "@/components/app/nav-item";
import { UserMenu } from "@/components/app/user-menu";
import { WorkspaceSwitcher } from "@/components/app/workspace-switcher";
import { Logo, LogoMark } from "@/components/shared/logo";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Separator } from "@/components/ui/separator";
import { Tooltip } from "@/components/ui/tooltip";
import { modules } from "@/lib/config";
import { cn } from "@/lib/utils";

/** Persistent desktop sidebar. Compact rail on tablet, hidden on mobile. */
export function Sidebar({
  collapsed,
  isTablet,
  onToggleCollapse,
  onOpenCommand,
}: {
  collapsed: boolean;
  isTablet: boolean;
  onToggleCollapse: () => void;
  onOpenCommand: () => void;
}) {
  return (
    <aside
      className={cn(
        "sticky top-0 hidden h-svh shrink-0 flex-col border-r bg-background transition-[width] duration-200 ease-emphasized md:flex",
        collapsed ? "w-[68px]" : "w-64",
      )}
    >
      <div
        className={cn(
          "flex h-14 shrink-0 items-center border-b",
          collapsed ? "justify-center" : "px-4",
        )}
      >
        <Link
          href="/"
          aria-label="MeetingOS home"
          className="rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
        >
          {collapsed ? (
            <LogoMark className="size-6" />
          ) : (
            <Logo />
          )}
        </Link>
      </div>

      <div className={cn("flex flex-col gap-1 p-3", collapsed && "items-center px-2")}>
        <WorkspaceSwitcher collapsed={collapsed} />
        <Tooltip content="Search — ⌘K" hidden={!collapsed}>
          <button
            type="button"
            onClick={onOpenCommand}
            className={cn(
              "flex h-9 items-center rounded-lg border bg-surface text-sm text-subtle-foreground transition-colors hover:bg-surface-strong hover:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
              collapsed ? "w-9 justify-center px-0" : "w-full gap-2.5 px-2.5",
            )}
            aria-label="Search MeetingOS"
          >
            <Search className="size-4 shrink-0" aria-hidden="true" />
            {!collapsed ? (
              <>
                <span className="flex-1 text-left">Search</span>
                <Kbd>⌘K</Kbd>
              </>
            ) : null}
          </button>
        </Tooltip>

        <Separator className="my-2" />

        <nav aria-label="Primary" className="flex w-full flex-col gap-1">
          {modules.map((module) => (
            <NavItem
              key={module.id}
              href={module.href}
              icon={module.icon}
              label={module.name}
              collapsed={collapsed}
            />
          ))}
        </nav>
      </div>

      <div
        className={cn(
          "mt-auto flex shrink-0 flex-col gap-1 border-t p-3",
          collapsed && "items-center px-2",
        )}
      >
        <UserMenu collapsed={collapsed} />
        {!isTablet ? (
          <Tooltip content={collapsed ? "Expand sidebar" : "Collapse sidebar"}>
            <Button
              variant="ghost"
              size={collapsed ? "icon-sm" : "sm"}
              onClick={onToggleCollapse}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-expanded={!collapsed}
              className={cn(collapsed && "w-9 px-0")}
            >
              {collapsed ? (
                <PanelLeftOpen aria-hidden="true" />
              ) : (
                <>
                  <PanelLeftClose aria-hidden="true" />
                  <span className="text-xs font-medium text-subtle-foreground">Collapse</span>
                </>
              )}
            </Button>
          </Tooltip>
        ) : null}
      </div>
    </aside>
  );
}
