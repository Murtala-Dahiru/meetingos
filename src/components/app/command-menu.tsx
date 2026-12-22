"use client";

import { useRouter } from "next/navigation";
import {
  ArrowRightLeft,
  Building2,
  CalendarDays,
  Inbox,
  LogOut,
  Play,
  Users,
} from "lucide-react";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { modules } from "@/lib/config";
import { routes } from "@/lib/routes";

/** Global ⌘K palette: navigate every module, settings section, and preview surface. */
export function CommandMenu({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();

  function go(href: string) {
    onOpenChange(false);
    router.push(href);
  }

  return (
    <CommandDialog open={open} onOpenChange={onOpenChange} title="Search MeetingOS">
      <CommandInput placeholder="Search modules, settings, and actions…" />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>

        <CommandGroup heading="Navigation">
          {modules.map((module) => (
            <CommandItem key={module.id} value={`${module.name} ${module.fullName}`} onSelect={() => go(module.href)}>
              <module.icon aria-hidden="true" />
              {module.fullName}
            </CommandItem>
          ))}
        </CommandGroup>

        <CommandGroup heading="Settings">
          <CommandItem value="settings organization members integrations" onSelect={() => go(routes.settings.root)}>
            <Building2 aria-hidden="true" />
            Organization & Settings
          </CommandItem>
          <CommandItem value="settings profile" onSelect={() => go(routes.settings.profile)}>
            <Users aria-hidden="true" />
            Profile settings
          </CommandItem>
          <CommandItem value="settings integrations connect" onSelect={() => go(routes.settings.integrations)}>
            <ArrowRightLeft aria-hidden="true" />
            Integrations
          </CommandItem>
        </CommandGroup>

        <CommandGroup heading="Actions">
          <CommandItem value="preview meeting workspace video" onSelect={() => go(routes.app.meetingWorkspace("preview"))}>
            <Play aria-hidden="true" />
            Open the meeting workspace preview
          </CommandItem>
          <CommandItem value="onboarding setup wizard" onSelect={() => go(routes.onboarding)}>
            <CalendarDays aria-hidden="true" />
            Re-run onboarding
          </CommandItem>
          <CommandItem value="inbox email chat messages" onSelect={() => go(routes.app.inbox)}>
            <Inbox aria-hidden="true" />
            Go to inbox
          </CommandItem>
          <CommandItem value="sign out logout" onSelect={() => go(routes.signIn)}>
            <LogOut aria-hidden="true" />
            Sign out
            <CommandShortcut>Preview</CommandShortcut>
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
