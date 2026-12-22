import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Inline callout shown by the auth screens when a submit fails. The message
 * comes from the auth gateway — real backend outcomes, not placeholder copy.
 */
export function AuthNotice({
  message,
  children,
  className,
}: {
  message: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "rounded-xl border border-info-200 bg-info-50 p-4 text-sm leading-relaxed text-info-700",
        className,
      )}
    >
      <div className="flex gap-2.5">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p>{message}</p>
          {children ? <div className="mt-2 font-medium">{children}</div> : null}
        </div>
      </div>
    </div>
  );
}
