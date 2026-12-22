"use client";

import { useRouter } from "next/navigation";
import {
  Building2,
  ChevronDown,
  ExternalLink,
  LifeBuoy,
  LogOut,
  Settings,
  SlidersHorizontal,
  User,
} from "lucide-react";
import { Avatar } from "@/components/ui/avatar";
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
import { useAccount } from "@/lib/account-context";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

/**
 * Account menu, anchored from the sidebar (desktop) and topbar (mobile).
 * Shows the signed-in account resolved on the server.
 */
export function UserMenu({
  collapsed = false,
  compact = false,
}: {
  collapsed?: boolean;
  compact?: boolean;
}) {
  const router = useRouter();
  const { preferences } = usePreferences();
  const account = useAccount();
  const name = account?.name || preferences.profile.name.trim() || "Guest";
  const email = account?.email || preferences.profile.email.trim() || "Not signed in";

  const showDetails = !collapsed && !compact;

  const trigger = (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={`Account menu for ${name}`}
        className={cn(
          "flex items-center rounded-lg p-1 text-left transition-colors hover:bg-surface-strong focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
          showDetails ? "w-full gap-2.5 pr-2" : "shrink-0",
        )}
      >
        <Avatar name={name} size="sm" />
        {showDetails ? (
          <>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-semibold text-foreground">{name}</span>
              <span className="block truncate text-2xs text-subtle-foreground">{email}</span>
            </span>
            <ChevronDown className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
          </>
        ) : null}
      </button>
    </DropdownMenuTrigger>
  );

  return (
    <DropdownMenu>
      {collapsed ? <Tooltip content={name}>{trigger}</Tooltip> : trigger}
      <DropdownMenuContent align="end" side="top" className="w-60">
        <DropdownMenuLabel>
          <span className="block truncate text-foreground">{name}</span>
          <span className="block truncate font-normal">{email}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push(routes.settings.profile)}>
          <User aria-hidden="true" />
          Profile
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.settings.appearance)}>
          <SlidersHorizontal aria-hidden="true" />
          Preferences
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.settings.root)}>
          <Settings aria-hidden="true" />
          Workspace settings
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.settings.organization)}>
          <Building2 aria-hidden="true" />
          Organization
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem disabled>
          <LifeBuoy aria-hidden="true" />
          Help center
          <span className="ml-auto text-2xs text-subtle-foreground">Coming soon</span>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.home)}>
          <ExternalLink aria-hidden="true" />
          MeetingOS website
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={async () => {
            // End the Supabase session server-side, then leave the app.
            await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => undefined);
            router.replace(routes.signIn);
            router.refresh();
          }}
        >
          <LogOut aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
