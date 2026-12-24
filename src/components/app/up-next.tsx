"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarClock } from "lucide-react";
import { eventHref } from "@/lib/calendar/model";
import { daysAway, showTime } from "@/lib/display-clock";
import { cn } from "@/lib/utils";

/**
 * Shell facts (unread count, the next event) and the "Up next" in the title bar
 * of every page: the next meeting is always one click away. From ten minutes
 * before the start until the end it takes the live colour and offers Join.
 */

interface NextEvent {
  id: string;
  occurrenceStartUtc: string;
  title: string;
  startUtc: string;
  endUtc: string;
  meetingRecordId: string | null;
}
interface ShellFacts {
  unread: number;
  next: NextEvent | null;
}

const ShellContext = React.createContext<ShellFacts>({ unread: 0, next: null });
export const useShellFacts = () => React.useContext(ShellContext);

const REFRESH_MS = 120_000;

export function ShellFactsProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const [facts, setFacts] = React.useState<ShellFacts>({ unread: 0, next: null });
  const pathname = usePathname();
  const loadedAt = React.useRef(0);

  const load = React.useCallback(async () => {
    if (!enabled || document.visibilityState !== "visible") return;
    loadedAt.current = Date.now();
    const data = await fetch("/api/shell")
      .then((response) => (response.ok ? response.json() : null))
      .catch(() => null);
    if (data?.ok) setFacts({ unread: data.unread, next: data.next });
  }, [enabled]);

  // On navigation, but not more often than every 20 seconds.
  React.useEffect(() => {
    if (Date.now() - loadedAt.current > 20_000) void load();
  }, [load, pathname]);

  React.useEffect(() => {
    const timer = window.setInterval(() => void load(), REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);

  return <ShellContext.Provider value={facts}>{children}</ShellContext.Provider>;
}

function describe(next: NextEvent, now: number): { label: string; soon: boolean; live: boolean } {
  const start = new Date(next.startUtc).getTime();
  const end = new Date(next.endUtc).getTime();
  if (now >= start && now < end) {
    const left = Math.max(1, Math.round((end - now) / 60_000));
    return { label: left < 90 ? `Now, ${left} min left` : "Now", soon: true, live: true };
  }
  const minutes = Math.max(1, Math.round((start - now) / 60_000));
  if (minutes < 60) return { label: `In ${minutes} min`, soon: minutes <= 10, live: false };
  const time = showTime(start, { hour: "numeric", minute: "2-digit" });
  const today = daysAway(start, now) === 0;
  return { label: today ? time : `Tomorrow, ${time}`, soon: false, live: false };
}

export function UpNext() {
  const { next } = useShellFacts();
  const [now, setNow] = React.useState<number | null>(null);
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the clock starts after mount (SSR-safe)
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!next || now === null || new Date(next.endUtc).getTime() <= now) return null;

  const { label, soon, live } = describe(next, now);
  const href = next.meetingRecordId
    ? soon
      ? `/meetings/join/${next.meetingRecordId}`
      : `/meetings/${next.meetingRecordId}`
    : eventHref(next.id, next.occurrenceStartUtc);

  return (
    <Link
      href={href}
      aria-label={soon && next.meetingRecordId ? `${label}, Join ${next.title}` : `${label}, ${next.title}`}
      className={cn(
        "ml-1 h-8 min-w-0 items-center gap-2 rounded-lg pl-2.5 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
        soon ? "hidden bg-live-600 pr-1 font-medium text-white hover:bg-live-700 dark:hover:bg-live-600 md:flex" : "hidden pr-2.5 text-muted-foreground hover:bg-chrome-hover xl:flex",
      )}
    >
      {live ? <span className="size-1.5 shrink-0 animate-live-pulse rounded-full bg-white" aria-hidden="true" /> : soon ? null : <CalendarClock className="size-4 shrink-0" strokeWidth={1.7} aria-hidden="true" />}
      <span className="shrink-0 tabular-nums">{label}</span>
      <span className={cn("min-w-0 truncate", soon ? "hidden 2xl:inline" : "text-foreground")}>{next.title}</span>
      {soon && next.meetingRecordId ? <span className="flex h-6 shrink-0 items-center rounded-md bg-white px-2 text-caption font-semibold text-[#a93812]">Join</span> : null}
    </Link>
  );
}
