import type { LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/**
 * Shown where a module expects a connected account (email, calendar, chat)
 * that the user has not linked. In Phase 1 all third-party integrations are
 * planned, so the default badge is honest about availability.
 */
export function IntegrationDisconnected({
  name,
  icon: Icon,
  description,
  action,
  statusLabel = "Planned",
  className,
}: {
  name: string;
  icon: LucideIcon;
  description: string;
  action?: React.ReactNode;
  statusLabel?: string;
  className?: string;
}) {
  return (
    <div
      className={
        "flex flex-col items-start gap-4 rounded-xl border border-dashed bg-surface/40 p-5 sm:flex-row sm:items-center sm:justify-between " +
        (className ?? "")
      }
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border bg-background text-muted-foreground">
          <Icon className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium text-foreground">{name}</p>
            <Badge variant="outline">Not connected</Badge>
            <Badge variant="warning">{statusLabel}</Badge>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{description}</p>
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}
