"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { LayoutGrid } from "lucide-react";
import { settingsSections } from "@/lib/config";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

const navLinkClass = (active: boolean) =>
  cn(
    "flex shrink-0 items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
    active
      ? "bg-brand-50 text-brand-700"
      : "text-muted-foreground hover:bg-surface-strong hover:text-foreground",
  );

/** Settings section navigation — vertical rail on desktop, scroll chips on mobile. */
export function SettingsNav() {
  const pathname = usePathname();
  const overviewActive = pathname === routes.settings.root;

  return (
    <nav
      aria-label="Settings sections"
      className="flex gap-1 overflow-x-auto pb-1 md:flex-col md:gap-0.5 md:overflow-visible md:pb-0"
    >
      <Link
        href={routes.settings.root}
        aria-current={overviewActive ? "page" : undefined}
        className={navLinkClass(overviewActive)}
      >
        <LayoutGrid className="size-4 shrink-0" aria-hidden="true" />
        Overview
      </Link>
      {settingsSections.map((section) => {
        const active = pathname === section.href;
        return (
          <Link
            key={section.id}
            href={section.href}
            aria-current={active ? "page" : undefined}
            className={navLinkClass(active)}
          >
            <section.icon className="size-4 shrink-0" aria-hidden="true" />
            {section.name}
          </Link>
        );
      })}
    </nav>
  );
}
