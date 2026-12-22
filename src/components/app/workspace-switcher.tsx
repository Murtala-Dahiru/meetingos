"use client";

import { useRouter } from "next/navigation";
import { ChevronsUpDown } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { usePreferences } from "@/lib/preferences";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * Workspace / organization switcher. Phase 1 keeps a single workspace per
 * device; the menu routes to organization setup and settings honestly.
 */
export function WorkspaceSwitcher({ collapsed }: { collapsed: boolean }) {
  const router = useRouter();
  const { preferences } = usePreferences();
  const workspaceName = preferences.workspace.name || "Personal Workspace";
  const initials = workspaceName
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");

  const trigger = (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={`Workspace: ${workspaceName}. Switch workspace.`}
        className={cn(
          "flex h-9 items-center rounded-lg border bg-surface text-sm font-medium text-foreground transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
          collapsed ? "w-9 justify-center px-0" : "w-full gap-2.5 px-2.5",
        )}
      >
        <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-brand-600 text-2xs font-bold text-white">
          {initials || "M"}
        </span>
        {!collapsed ? (
          <>
            <span className="min-w-0 flex-1 truncate text-left">{workspaceName}</span>
            <ChevronsUpDown className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
          </>
        ) : null}
      </button>
    </DropdownMenuTrigger>
  );

  return (
    <DropdownMenu>
      {collapsed ? <Tooltip content={workspaceName}>{trigger}</Tooltip> : trigger}
      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
        <DropdownMenuItem>
          <span className="flex size-4.5 shrink-0 items-center justify-center rounded-md bg-brand-600 text-[9px] font-bold text-white">
            {initials || "M"}
          </span>
          <span className="truncate">{workspaceName}</span>
          <span className="ml-auto text-2xs text-subtle-foreground">Current</span>
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push(routes.onboarding)}>
          Organization setup
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.settings.organization)}>
          Organization settings
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
