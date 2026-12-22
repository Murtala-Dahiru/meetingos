import { cn } from "@/lib/utils";

/**
 * Right-side contextual panel used by module pages on wide viewports.
 * Sticky under the topbar; collapses away below xl.
 */
export function ContextPanel({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <aside className={cn("hidden w-80 shrink-0 xl:block", className)} aria-label={title}>
      <div className="sticky top-20 space-y-4">
        <div>
          <h2 className="text-sm font-semibold tracking-tight text-foreground">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-xs leading-relaxed text-subtle-foreground">{description}</p>
          ) : null}
        </div>
        {children}
      </div>
    </aside>
  );
}
