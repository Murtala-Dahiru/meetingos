import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Empty state: the workhorse of Phase 1 module shells. Explains what will be
 * available and offers real actions where possible.
 */
export function EmptyState({
  icon: Icon,
  title,
  description,
  actions,
  size = "md",
  className,
}: {
  icon?: LucideIcon;
  title: string;
  description?: string;
  actions?: React.ReactNode;
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center text-center",
        size === "sm" && "px-4 py-8",
        size === "md" && "px-6 py-12",
        size === "lg" && "px-6 py-16",
        className,
      )}
    >
      {Icon ? (
        <span
          className={cn(
            "mb-4 flex items-center justify-center rounded-xl border bg-surface text-muted-foreground [&_svg]:size-5",
            size === "sm" ? "size-9 [&_svg]:size-4" : "size-11",
          )}
        >
          <Icon aria-hidden="true" />
        </span>
      ) : null}
      <p className="text-sm font-semibold text-foreground">{title}</p>
      {description ? (
        <p className="mt-1 max-w-sm text-sm leading-relaxed text-muted-foreground">
          {description}
        </p>
      ) : null}
      {actions ? <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">{actions}</div> : null}
    </div>
  );
}
