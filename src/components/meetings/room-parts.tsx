"use client";

import { formatCountdown, useNow } from "@/components/workspace/panel-primitives";
import { cn } from "@/lib/utils";
import type { TimerState } from "@/lib/workspace/protocol";
import { timeLeft } from "@/lib/workspace/timer";

/** Counts by itself, so the rest of the meeting isn't drawn again every second. */
export function Elapsed({ since }: { since: number | null }) {
  const now = useNow(1000);
  if (!since) return null;
  const total = Math.max(0, Math.floor((now - since) / 1000));
  const pad = (value: number) => String(value).padStart(2, "0");
  const hours = Math.floor(total / 3600);
  return (
    <span className="tabular-nums" title="Time since the meeting started">
      {hours > 0 ? `${hours}:` : ""}
      {pad(Math.floor((total % 3600) / 60))}:{pad(total % 60)}
    </span>
  );
}

export function TimerChip({ timer }: { timer: TimerState }) {
  const now = useNow(500);
  const left = timeLeft(timer, Math.max(now, timer.startedAtMs ?? 0));
  const over = left !== null && left < 0;
  return (
    <span role="timer" aria-label="Shared timer" className={cn("rounded-full px-2 py-0.5 font-semibold tabular-nums", over ? "bg-[#d9474c] text-white" : "bg-white/10 text-white")}>
      {formatCountdown(left)}
    </span>
  );
}
