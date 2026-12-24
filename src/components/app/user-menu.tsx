"use client";

import { useRouter } from "next/navigation";
import {
  Building2,
  ChevronDown,
  ExternalLink,
  LifeBuoy,
  LogOut,
  Monitor,
  Moon,
  Settings,
  Sun,
  SlidersHorizontal,
  User,
} from "lucide-react";
import { useChat, useWatch } from "@/components/communicate/chat-provider";
import { Avatar } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip } from "@/components/ui/tooltip";
import { useAccount } from "@/lib/account-context";
import { useTheme, type ThemePreference } from "@/lib/theme";
import { routes } from "@/lib/routes";
import { beforeSignOut } from "@/lib/communicate/before-sign-out";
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
  const account = useAccount();
  const photo = useChat((chat) => (chat.me ? chat.presence[chat.me]?.photo : null));
  const me = useChat((chat) => chat.me);
  useWatch(me ? [me] : []);
  const name = account?.name || "Guest";
  const email = account?.email || "Not signed in";

  const showDetails = !collapsed && !compact;
  const { theme, setTheme } = useTheme();
  const themes: { value: ThemePreference; label: string; icon: typeof Sun }[] = [
    { value: "light", label: "Light", icon: Sun },
    { value: "dark", label: "Dark", icon: Moon },
    { value: "system", label: "Match system", icon: Monitor },
  ];

  const trigger = (
    <DropdownMenuTrigger asChild>
      <button
        type="button"
        aria-label={`Account menu for ${name}`}
        className={cn(
          "flex items-center rounded-lg p-1 text-left transition-colors hover:bg-surface-strong/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
          showDetails ? "w-full gap-2.5 pr-2" : "shrink-0",
        )}
      >
        <Avatar name={name} src={photo ?? undefined} size="sm" aria-hidden="true" />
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
      <DropdownMenuContent align="end" side={compact ? "bottom" : "top"} className="w-60">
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
          Appearance
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.settings.root)}>
          <Settings aria-hidden="true" />
          Settings
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => router.push(routes.settings.organization)}>
          <Building2 aria-hidden="true" />
          Organization
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        {themes.map((option) => (
          <DropdownMenuCheckboxItem
            key={option.value}
            checked={theme === option.value}
            onSelect={(event) => {
              event.preventDefault();
              setTheme(option.value);
            }}
          >
            <option.icon aria-hidden="true" />
            {option.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => router.push("/settings/help")}>
          <LifeBuoy aria-hidden="true" />
          Help and about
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
            await beforeSignOut();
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
