"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/**
 * Sidebar navigation item. The active item is "lifted" onto the card surface
 * (white in light, one step up in dark) with a cobalt icon — a calm, legible
 * selected state rather than a tinted pill.
 */
export function NavItem({
  href,
  icon: Icon,
  label,
  collapsed,
  shortcut,
  onClick,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  collapsed: boolean;
  /** Optional keyboard hint shown on hover in the expanded sidebar. */
  shortcut?: string;
  onClick?: () => void;
}) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  const link = (
    <Link
      href={href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/nav relative flex h-8 items-center gap-2.5 rounded-lg text-[13px] font-medium transition-[background-color,color,box-shadow] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
        collapsed ? "w-9 justify-center px-0" : "px-2.5",
        active
          ? "bg-background text-foreground shadow-xs ring-1 ring-border"
          : "text-muted-foreground hover:bg-surface-strong/80 hover:text-foreground",
      )}
    >
      <Icon
        className={cn(
          "size-4 shrink-0 transition-colors",
          active ? "text-brand-600" : "text-subtle-foreground group-hover/nav:text-foreground",
        )}
        strokeWidth={active ? 2.1 : 1.8}
        aria-hidden="true"
      />
      {!collapsed ? (
        <>
          <span className="truncate">{label}</span>
          {shortcut ? (
            <span className="ml-auto text-[10px] text-subtle-foreground opacity-0 transition-opacity group-hover/nav:opacity-100">
              {shortcut}
            </span>
          ) : null}
        </>
      ) : (
        <span className="sr-only">{label}</span>
      )}
    </Link>
  );

  return collapsed ? (
    <Tooltip content={label} side="right">
      {link}
    </Tooltip>
  ) : (
    link
  );
}
