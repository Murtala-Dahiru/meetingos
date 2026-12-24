import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Inline callout shown by the auth screens when a submit fails. The message
 * comes from the auth gateway — real backend outcomes, not placeholder copy.
 */
export function AuthNotice({
  message,
  tone = "info",
  children,
  className,
}: {
  message: string;
  /** "danger" when something the person tried did not work. */
  tone?: "info" | "danger";
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="alert"
      className={cn(
        "rounded-xl border p-4 text-sm leading-relaxed",
        tone === "danger" ? "border-danger-200 bg-danger-50 text-danger-700" : "border-info-200 bg-info-50 text-info-700",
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
