"use client";

import * as React from "react";
import Link from "next/link";
import { Check, ExternalLink, Minimize2, Pause, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { PriorityItem } from "@/lib/server/home/priorities";

/**
 * Focus view — one commitment, a timer, and nothing else. A mode of Home,
 * not a module: exiting returns to the standard layout. The timer is local
 * and unobtrusive (no streaks, no scores, no monitoring).
 */

const PRESETS = [15, 25, 45];

export function FocusView({
  item,
  timeZone,
  onExit,
  onComplete,
  completing,
}: {
  item: PriorityItem;
  timeZone: string;
  onExit: () => void;
  onComplete: () => void;
  completing: boolean;
}) {
  const [presetMinutes, setPresetMinutes] = React.useState(25);
  const [secondsLeft, setSecondsLeft] = React.useState(25 * 60);
  const [running, setRunning] = React.useState(true);
  const [finished, setFinished] = React.useState(false);

  React.useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.key === "Escape") onExit();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onExit]);

  React.useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setSecondsLeft((current) => {
        if (current <= 1) {
          setRunning(false);
          setFinished(true);
          return 0;
        }
        return current - 1;
      });
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [running]);

  const choosePreset = (minutes: number) => {
    setPresetMinutes(minutes);
    setSecondsLeft(minutes * 60);
    setRunning(true);
    setFinished(false);
  };

  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  const progress = 1 - secondsLeft / (presetMinutes * 60);

  const dueLabel = item.dueAt
    ? new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(item.dueAt))
    : "No due date";

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background/95 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Focus mode">
      {/* Minimal chrome */}
      <div className="flex items-center justify-between px-4 py-3 sm:px-6">
        <p className="text-xs font-medium uppercase tracking-widest text-subtle-foreground">Focus</p>
        <Button variant="ghost" size="sm" onClick={onExit}>
          <Minimize2 className="size-3.5" aria-hidden="true" />
          Exit focus
          <kbd className="ml-1 rounded border bg-surface px-1.5 text-[10px]">Esc</kbd>
        </Button>
      </div>

      <div className="flex flex-1 flex-col items-center justify-center gap-8 px-4 pb-16">
        <div className="max-w-xl text-center">
          <h2 className="text-balance text-2xl font-semibold tracking-tight text-foreground">{item.title}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {item.sourceLabel} · due {dueLabel} · {item.ownerName}
          </p>
          <Link
            href={item.href}
            className="mt-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 underline-offset-4 hover:underline"
          >
            Open source
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </Link>
        </div>

        {/* Timer */}
        <div className="flex flex-col items-center gap-5">
          <div className="relative flex size-56 items-center justify-center">
            <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden="true">
              <circle cx="50" cy="50" r="46" fill="none" strokeWidth="3" className="stroke-border" />
              <circle
                cx="50"
                cy="50"
                r="46"
                fill="none"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={`${2 * Math.PI * 46}`}
                strokeDashoffset={`${2 * Math.PI * 46 * (1 - progress)}`}
                className="stroke-brand-500 transition-[stroke-dashoffset] duration-1000 ease-linear"
              />
            </svg>
            <div className="text-center">
              <p className={cn("text-5xl font-light tabular-nums tracking-tight", finished ? "text-brand-600" : "text-foreground")}>
                {String(minutes).padStart(2, "0")}:{String(seconds).padStart(2, "0")}
              </p>
              <p className="mt-1 text-xs text-subtle-foreground">{finished ? "Session complete" : running ? "Focusing" : "Paused"}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => (finished ? choosePreset(presetMinutes) : setRunning((r) => !r))}
            >
              {finished ? (
                <>
                  <RotateCcw className="size-3.5" aria-hidden="true" />
                  Again
                </>
              ) : running ? (
                <>
                  <Pause className="size-3.5" aria-hidden="true" />
                  Pause
                </>
              ) : (
                <>
                  <Play className="size-3.5" aria-hidden="true" />
                  Resume
                </>
              )}
            </Button>
            <div className="flex rounded-lg border bg-surface p-0.5" role="group" aria-label="Session length">
              {PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => choosePreset(preset)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs font-medium transition-colors",
                    presetMinutes === preset ? "bg-brand-600 text-white" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {preset}m
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button variant="primary" onClick={onComplete} disabled={completing || !item.canComplete}>
            <Check className="size-4" aria-hidden="true" />
            {completing ? "Marking complete…" : "Mark complete"}
          </Button>
          {!item.canComplete ? (
            <p className="text-xs text-subtle-foreground">This item needs a decision in its source module.</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
