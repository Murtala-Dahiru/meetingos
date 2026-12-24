"use client";

import { useRouter } from "next/navigation";
import {
  CalendarPlus,
  Mail,
  Plus,
  UserPlus,
  Video,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { routes } from "@/lib/routes";

/**
 * Quick-create menu: each entry opens the module's real creation flow
 * (instant/scheduled meeting, event dialog, composer, contact directory).
 */
export function QuickCreate() {
  const router = useRouter();

  const items = [
    {
      icon: Video,
      label: "Meeting",
      hint: "Start or schedule",
      href: routes.app.meetings,
    },
    {
      icon: CalendarPlus,
      label: "Event",
      hint: "Add to calendar",
      href: `${routes.app.calendar}?new=1`,
    },
    {
      icon: Mail,
      label: "Message",
      hint: "Compose email",
      href: `${routes.app.inbox}?compose=1`,
    },
    {
      icon: UserPlus,
      label: "Contact",
      hint: "Open the directory",
      href: `${routes.app.people}?tab=directory`,
    },
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" aria-label="Create new">
          <Plus />
          <span className="hidden sm:inline">New</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel>Create</DropdownMenuLabel>
        {items.map((item) => (
          <DropdownMenuItem key={item.label} onSelect={() => router.push(item.href)}>
            <item.icon aria-hidden="true" />
            <span className="flex-1">{item.label}</span>
            <span className="text-2xs text-subtle-foreground">{item.hint}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
