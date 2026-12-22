import { cn } from "@/lib/utils";

export type StatusTone = "success" | "warning" | "danger" | "info" | "brand" | "neutral";

const toneDot: Record<StatusTone, string> = {
  success: "bg-success-600 ring-success-100",
  warning: "bg-warning-600 ring-warning-100",
  danger: "bg-danger-600 ring-danger-100",
  info: "bg-info-600 ring-info-100",
  brand: "bg-brand-600 ring-brand-100",
  neutral: "bg-border-strong ring-surface",
};

const toneLabel: Record<StatusTone, string> = {
  success: "text-success-700",
  warning: "text-warning-700",
  danger: "text-danger-700",
  info: "text-info-700",
  brand: "text-brand-700",
  neutral: "text-muted-foreground",
};

/** Compact status dot with an optional label, used across tables and headers. */
export function StatusIndicator({
  status,
  label,
  pulse = false,
  className,
}: {
  status: StatusTone;
  label?: string;
  pulse?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <span className="relative flex size-2">
        {pulse ? (
          <span className={cn("absolute inline-flex size-full animate-ping rounded-full opacity-60", toneDot[status])} />
        ) : null}
        <span className={cn("relative inline-flex size-2 rounded-full ring-3", toneDot[status])} />
      </span>
      {label ? <span className={cn("text-xs font-medium", toneLabel[status])}>{label}</span> : null}
    </span>
  );
}
