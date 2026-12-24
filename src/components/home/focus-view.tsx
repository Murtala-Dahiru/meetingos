"use client";

import * as React from "react";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Check, ExternalLink, Pause, Play, RotateCcw, X } from "lucide-react";
import { useHome } from "@/components/home/use-home";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented";
import type { Commitment } from "@/lib/home/model";

/**
 * One commitment, a timer, and nothing else. A mode of Home, not a module.
 * The timer stays on this device: no streaks, no scores, nothing recorded.
 */

const LENGTHS = ["15", "25", "45"] as const;
const ROUND = 2 * Math.PI * 46;

export function FocusView({ item, busy, onExit, onComplete }: { item: Commitment; busy: boolean; onExit: () => void; onComplete: () => void }) {
  const { clock } = useHome();
  const [length, setLength] = React.useState<(typeof LENGTHS)[number]>("25");
  // The end is a moment, so a sleeping tab doesn't stretch the session.
  const [timer, setTimer] = React.useState<{ left: number; endsAt: number | null }>({ left: 25 * 60_000, endsAt: null });
  const total = Number(length) * 60_000;
  const start = (left: number) => setTimer({ left, endsAt: Date.now() + left });

  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the clock starts when the view is on screen
    setTimer({ left: 25 * 60_000, endsAt: Date.now() + 25 * 60_000 });
  }, []);
  React.useEffect(() => {
    if (timer.endsAt === null) return;
    const { endsAt } = timer;
    const tick = window.setInterval(() => {
      const left = endsAt - Date.now();
      setTimer(left <= 0 ? { left: 0, endsAt: null } : { left, endsAt });
    }, 500);
    return () => window.clearInterval(tick);
  }, [timer]);

  const seconds = Math.ceil(timer.left / 1000);
  const over = timer.left <= 0;
  const running = timer.endsAt !== null;
  return (
    <DialogPrimitive.Root open onOpenChange={(next) => !next && onExit()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content aria-describedby={undefined} className="fixed inset-0 z-50 flex animate-fade-in flex-col overflow-y-auto bg-background outline-none">
          <div className="flex items-center justify-between px-4 py-3 sm:px-6">
            <p className="text-caption font-medium text-muted-foreground">Focus</p>
            <Button variant="ghost" size="sm" className="max-sm:h-11" onClick={onExit}>
              <X aria-hidden="true" /> Leave focus
            </Button>
          </div>
          <div className="flex flex-1 flex-col items-center justify-center gap-8 px-4 pb-16">
            <div className="max-w-xl text-center">
              <DialogPrimitive.Title className="text-balance text-title-2 font-semibold text-foreground">{item.title}</DialogPrimitive.Title>
              <p className="mt-2 text-body text-muted-foreground">{[item.from, item.dueAt ? `due ${clock.when(item.dueAt)}` : null].filter(Boolean).join(", ")}</p>
              <Link href={item.href} className="mt-3 inline-flex items-center gap-1 text-body font-medium text-brand-700 underline-offset-4 hover:underline">
                Open it <ExternalLink className="size-3.5" aria-hidden="true" />
              </Link>
            </div>
            <div className="relative flex size-56 items-center justify-center">
              <svg viewBox="0 0 100 100" className="absolute inset-0 -rotate-90" aria-hidden="true">
                <circle cx="50" cy="50" r="46" fill="none" strokeWidth="3" className="stroke-border" />
                <circle cx="50" cy="50" r="46" fill="none" strokeWidth="3" strokeLinecap="round" strokeDasharray={ROUND} strokeDashoffset={ROUND * Math.min(1, timer.left / total)} className="stroke-brand-600" />
              </svg>
              <div className="text-center">
                <p role="timer" className="text-5xl font-light tabular-nums tracking-tight text-foreground">
                  {String(Math.floor(seconds / 60)).padStart(2, "0")}:{String(seconds % 60).padStart(2, "0")}
                </p>
                <p className="mt-1 text-caption text-muted-foreground" aria-live="polite">
                  {over ? "Time is up" : running ? "Focusing" : "Paused"}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2">
              <Button variant="outline" size="sm" className="max-sm:h-11" onClick={() => (over ? start(total) : running ? setTimer({ left: timer.left, endsAt: null }) : start(timer.left))}>
                {over ? <RotateCcw aria-hidden="true" /> : running ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
                {over ? "Again" : running ? "Pause" : "Resume"}
              </Button>
              <SegmentedControl
                size="sm"
                aria-label="Minutes"
                options={LENGTHS.map((value) => ({ value, label: `${value} min` }))}
                value={length}
                onValueChange={(value) => {
                  setLength(value);
                  start(Number(value) * 60_000);
                }}
              />
            </div>
            <Button variant="primary" className="max-sm:h-11" loading={busy} onClick={onComplete}>
              {busy ? null : <Check aria-hidden="true" />} Mark done
            </Button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
