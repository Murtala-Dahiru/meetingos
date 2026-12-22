import type { LucideIcon } from "lucide-react";
import { AlertTriangle, RotateCcw, ShieldOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";

/** Something failed and the user can try again. */
export function ErrorState({
  title = "Something went wrong",
  description = "An unexpected error occurred. Try again, and if it keeps happening, let us know.",
  onRetry,
  retryLabel = "Try again",
  className,
}: {
  title?: string;
  description?: string;
  onRetry?: () => void;
  retryLabel?: string;
  className?: string;
}) {
  return (
    <EmptyState
      className={className}
      icon={AlertTriangle}
      title={title}
      description={description}
      actions={
        onRetry ? (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCcw aria-hidden="true" />
            {retryLabel}
          </Button>
        ) : undefined
      }
    />
  );
}

/** The user's role does not grant access to this surface. */
export function PermissionDenied({
  title = "You don't have access to this",
  description = "Your current role doesn't include permission for this area. Ask a workspace administrator for access.",
  icon,
  className,
}: {
  title?: string;
  description?: string;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <EmptyState
      className={className}
      icon={icon ?? ShieldOff}
      title={title}
      description={description}
    />
  );
}
