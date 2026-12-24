import { AppBreadcrumbs } from "@/components/app/app-breadcrumbs";
import { cn } from "@/lib/utils";

/**
 * Page furniture for module surfaces.
 *
 * PageContainer — the content sheet's padding and width (full width up to
 * 1400px, so lists and tables use the screen; forms constrain themselves).
 * PageHeader — a working header, not a hero: 24/32 semibold title, one quiet
 * line of context, actions on the same row. Deeper pages get a trail above.
 */
export function PageContainer({ className, ...props }: React.ComponentPropsWithRef<"div">) {
  return (
    <div
      className={cn("mx-auto w-full max-w-[1400px] px-4 pb-12 pt-5 sm:px-6 lg:px-10 lg:pt-7", className)}
      {...props}
    />
  );
}

export function PageHeader({
  title,
  description,
  actions,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-1", className)}>
      <AppBreadcrumbs />
      <div className="flex min-h-9 flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h1 className="truncate text-title-2 font-semibold text-foreground">{title}</h1>
          {description ? (
            <p className="mt-0.5 max-w-3xl text-[13px] leading-5 text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
    </div>
  );
}

/** Heading of a flat page section: 15px title, optional count, one action. */
export function SectionTitle({
  title,
  count,
  action,
  id,
  className,
}: {
  title: string;
  count?: number;
  action?: React.ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div className={cn("flex min-h-9 items-center justify-between gap-3 border-b pb-1.5", className)}>
      <h2 id={id} className="text-[15px] font-semibold leading-5 tracking-[-0.01em] text-foreground">
        {title}
        {count ? <span className="ml-2 font-normal tabular-nums text-subtle-foreground">{count}</span> : null}
      </h2>
      {action}
    </div>
  );
}
