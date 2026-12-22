"use client";

import * as React from "react";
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
import { useToast } from "@/components/ui/toast";
import { useAccount } from "@/lib/account-context";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

function initialsOf(name: string) {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");
}

/**
 * Organization switcher. The list comes from the server (real memberships);
 * switching is verified server-side (POST /api/orgs/active) before the page
 * re-renders in the new organization.
 */
export function WorkspaceSwitcher({ collapsed }: { collapsed: boolean }) {
  const router = useRouter();
  const { toast } = useToast();
  const account = useAccount();
  const [switching, setSwitching] = React.useState(false);
  const active = account?.activeOrganization;
  const workspaceName = active?.name ?? "Personal Workspace";
  const initials = initialsOf(workspaceName);

  async function switchTo(organizationId: string) {
    if (organizationId === active?.organizationId || switching) return;
    setSwitching(true);
    const response = await fetch("/api/orgs/active", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId }),
    }).catch(() => null);
    setSwitching(false);
    if (!response?.ok) {
      toast({ title: "Couldn't switch workspace", description: "Refresh and try again.", variant: "danger" });
      return;
    }
    router.refresh();
  }

  const trigger = (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={`Workspace: ${workspaceName}. Switch workspace.`}
        aria-busy={switching}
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
        {(account?.memberships ?? []).map((m) => (
          <DropdownMenuItem key={m.organizationId} onSelect={() => void switchTo(m.organizationId)}>
            <span className="flex size-4.5 shrink-0 items-center justify-center rounded-md bg-brand-600 text-[9px] font-bold text-white">
              {initialsOf(m.name) || "M"}
            </span>
            <span className="truncate">{m.name}</span>
            <span className="ml-auto text-2xs text-subtle-foreground">
              {m.organizationId === active?.organizationId ? "Current" : m.personal ? "Personal" : m.role}
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push(routes.settings.organization)}>
          Organization settings
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.settings.members)}>
          Members
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
