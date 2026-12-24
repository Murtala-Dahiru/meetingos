import { cn } from "@/lib/utils";

/**
 * The MeetingOS mark: an ink tile carrying a geometric "m" drawn as one
 * continuous stroke (Conversation Continuity), with a single cobalt signal
 * point — the same accent the product uses for intelligence and focus.
 */
export function LogoMark({
  className,
  tone = "auto",
}: {
  className?: string;
  /** "auto" follows the theme's ink; "dark"/"light" pin it for fixed backgrounds. */
  tone?: "auto" | "dark" | "light";
}) {
  const tile = tone === "light" ? "#ffffff" : tone === "dark" ? "#17181b" : "var(--color-ink)";
  const stroke =
    tone === "light" ? "#17181b" : tone === "dark" ? "#ffffff" : "var(--color-ink-foreground)";
  return (
    <svg viewBox="0 0 32 32" fill="none" className={cn("size-6 shrink-0", className)} aria-hidden="true">
      <rect width="32" height="32" rx="8.5" fill={tile} />
      <path
        d="M9.6 22.4v-8a2.9 2.9 0 0 1 5.8 0v8m0-8a2.9 2.9 0 0 1 5.8 0v8"
        stroke={stroke}
        strokeWidth="2.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24.6" cy="8.6" r="2.1" fill="#5a76f2" />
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
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LogoMark className={markClassName} tone={tone === "dark" ? "light" : "auto"} />
      <span
        className={cn(
          "text-[15px] font-semibold tracking-[-0.02em]",
          tone === "dark" ? "text-white" : "text-foreground",
          textClassName,
        )}
      >
        Meeting<span className={tone === "dark" ? "text-white/55" : "text-subtle-foreground"}>OS</span>
      </span>
    </span>
  );
}
