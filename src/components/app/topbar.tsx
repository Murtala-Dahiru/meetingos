"use client";

import { Menu, Search } from "lucide-react";
import { AppBreadcrumbs } from "@/components/app/app-breadcrumbs";
import { DemoModeBadge } from "@/components/app/demo-mode-badge";
import { Notifications } from "@/components/app/notifications";
import { QuickCreate } from "@/components/app/quick-create";
import { UserMenu } from "@/components/app/user-menu";
import { Button } from "@/components/ui/button";

/** Sticky application topbar: breadcrumbs on the left, global actions right. */
export function Topbar({
  onOpenMobileNav,
  onOpenCommand,
}: {
  onOpenMobileNav: () => void;
  onOpenCommand: () => void;
}) {
  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b bg-background/85 px-4 backdrop-blur-md sm:gap-3 sm:px-6">
      <Button
        variant="ghost"
        size="icon-sm"
        className="md:hidden"
        aria-label="Open navigation"
        onClick={onOpenMobileNav}
      >
        <Menu />
      </Button>

      <div className="min-w-0 flex-1">
        <AppBreadcrumbs />
      </div>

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
      <Notifications />
      <QuickCreate />
      <div className="md:hidden">
        <UserMenu compact />
      </div>
    </header>
  );
}
