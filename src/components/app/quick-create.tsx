"use client";

import { useRouter } from "next/navigation";
import {
  CalendarPlus,
  Mail,
  Plus,
  UserPlus,
  Video,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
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
 * Quick-create menu. Create flows ship with their modules, so every entry
 * routes to the module's designed surface — clearly badged "Soon".
 */
export function QuickCreate() {
  const router = useRouter();

  const items = [
    {
      icon: Video,
      label: "New meeting",
      href: routes.app.meetingWorkspace("preview"),
    },
    {
      icon: CalendarPlus,
      label: "New event",
      href: routes.app.calendar,
    },
    {
      icon: Mail,
      label: "New message",
      href: routes.app.inbox,
    },
    {
      icon: UserPlus,
      label: "New contact",
      href: routes.app.people,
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
            {item.label}
            <Badge variant="outline" size="sm" className="ml-auto">
              Soon
            </Badge>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
