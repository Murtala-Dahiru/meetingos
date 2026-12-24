"use client";

/**
 * Shared workspace panel primitives — one coherent product language for
 * every surface in the Live Room and the persistent workspace: compact
 * section headers, status chips, empty states, inline forms. Collaboration
 * surfaces stay clean and light (white) against the dark media room.
 */

import * as React from "react";
import { cn } from "@/lib/utils";

export function PanelHeader({
  icon,
  title,
  count,
  actions,
}: {
  icon?: React.ReactNode;
  title: string;
  count?: number;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b px-4">
      {icon}
      <h2 className="text-[14px] font-semibold text-foreground">{title}</h2>
      {count !== undefined && count > 0 ? (
        <span className="rounded-full bg-surface-strong px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
          {count}
        </span>
      ) : null}
      <div className="ml-auto flex items-center gap-1.5">{actions}</div>
    </div>
  );
}

const CHIP_TONES: Record<string, string> = {
  neutral: "bg-surface-strong text-muted-foreground",
  brand: "bg-brand-50 text-brand-700",
  green: "bg-success-50 text-success-700",
  amber: "bg-warning-50 text-warning-700",
  red: "bg-danger-50 text-danger-700",
  sky: "bg-info-50 text-info-700",
  violet: "bg-brand-50 text-brand-700",
};

export type ChipTone = keyof typeof CHIP_TONES;

export function Chip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: ChipTone;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
        CHIP_TONES[tone] ?? CHIP_TONES.neutral,
        className,
      )}
    >
      {children}
    </span>
  );
}

export function EmptyHint({ icon, children }: { icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
      {icon ? <div className="text-muted-foreground/60">{icon}</div> : null}
      <p className="max-w-sm text-[13px] leading-5 text-muted-foreground">{children}</p>
    </div>
  );
}

export function NoticeRow({ children }: { children: React.ReactNode }) {
  return (
    <div role="status" className="mx-3 mt-2 rounded-lg bg-warning-50 px-3 py-2 text-xs text-warning-700">
      {children}
    </div>
  );
}

/** Compact labeled text input used across workspace forms. */
export function MiniInput(props: React.ComponentProps<"input">) {
  return (
    <input
      {...props}
      className={cn(
        "w-full rounded-md border bg-background px-2.5 py-1.5 text-sm shadow-none outline-none",
        "placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-brand-500/40",
        props.className,
      )}
    />
  );
}

export function MiniTextarea(props: React.ComponentProps<"textarea">) {
  return (
    <textarea
      {...props}
      className={cn(
        "w-full resize-none rounded-md border bg-background px-2.5 py-1.5 text-sm shadow-none outline-none",
        "placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-brand-500/40",
        props.className,
      )}
    />
  );
}

export function IconButton({
  label,
  onClick,
  disabled,
  tone = "default",
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "danger" | "brand";
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors",
        "hover:bg-surface-strong hover:text-foreground disabled:pointer-events-none disabled:opacity-40",
        tone === "danger" && "hover:bg-danger-50 hover:text-danger-700",
        tone === "brand" && "hover:bg-brand-50 hover:text-brand-600",
      )}
    >
      {children}
    </button>
  );
}

/** The time, for comparing with deadlines; it moves on by itself. */
export function useNow(everyMs = 30_000): number {
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => {
    // Also at once: this may have been out of sight for a while.
    const first = window.setTimeout(() => setNow(Date.now()), 0);
    const timer = window.setInterval(() => setNow(Date.now()), everyMs);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [everyMs]);
  return now;
}

/** Time left as mm:ss or h:mm:ss; "+" once it has run over. */
export function formatCountdown(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "--:--";
  // Counts down to 00:00 and up again from there.
  const total = ms >= 0 ? Math.ceil(ms / 1000) : Math.floor(-ms / 1000);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  const text = hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${pad(minutes)}:${pad(seconds)}`;
  return ms <= -1000 ? `+${text}` : text;
}

/** Shared status/tone maps so chips stay consistent across panels. */
export const DECISION_STATUS_TONE: Record<string, ChipTone> = {
  proposed: "neutral",
  "under-discussion": "sky",
  "pending-approval": "amber",
  approved: "green",
  rejected: "red",
  deferred: "violet",
  superseded: "neutral",
};

export const ACTION_STATUS_TONE: Record<string, ChipTone> = {
  proposed: "amber",
  assigned: "sky",
  accepted: "brand",
  blocked: "red",
  completed: "green",
  cancelled: "neutral",
};

export const PRIORITY_TONE: Record<string, ChipTone> = {
  low: "neutral",
  normal: "sky",
  high: "amber",
  urgent: "red",
};
