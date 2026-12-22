"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** Sidebar navigation item with active state and tooltip in collapsed mode. */
export function NavItem({
  href,
  icon: Icon,
  label,
  collapsed,
  onClick,
}: {
  href: string;
  icon: LucideIcon;
  label: string;
  collapsed: boolean;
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
        "flex h-9 items-center gap-2.5 rounded-lg text-sm font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
        collapsed ? "w-9 justify-center px-0" : "px-2.5",
        active
          ? "bg-brand-50 text-brand-700"
          : "text-muted-foreground hover:bg-surface-strong hover:text-foreground",
      )}
    >
      <Icon className="size-4.5 shrink-0" aria-hidden="true" />
      {!collapsed ? <span className="truncate">{label}</span> : <span className="sr-only">{label}</span>}
    </Link>
  );

  return collapsed ? (
    <Tooltip content={label}>{link}</Tooltip>
  ) : link;
}
