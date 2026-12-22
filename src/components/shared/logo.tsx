import { cn } from "@/lib/utils";

/**
 * The MeetingOS mark: a rounded square in brand indigo with a geometric "m"
 * monogram drawn as continuous strokes — a nod to Conversation Continuity.
 */

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      className={cn("size-6 shrink-0", className)}
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="var(--color-brand-600)" />
      <path
        d="M10.8 22v-8.2a2.6 2.6 0 0 1 5.2 0V22M16 13.8a2.6 2.6 0 0 1 5.2 0V22"
        stroke="white"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function Logo({
  className,
  markClassName,
  textClassName,
  tone = "light",
}: {
  className?: string;
  markClassName?: string;
  textClassName?: string;
  /** "dark" renders the wordmark for dark backgrounds (auth brand panel, etc.). */
  tone?: "light" | "dark";
}) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <LogoMark className={markClassName} />
      <span
        className={cn(
          "text-[15px] font-semibold tracking-tight",
          tone === "dark" ? "text-white" : "text-foreground",
          textClassName,
        )}
      >
        Meeting<span className={tone === "dark" ? "text-brand-300" : "text-brand-600"}>OS</span>
      </span>
    </span>
  );
}
