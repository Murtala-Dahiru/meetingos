"use client";

import * as React from "react";
import { cn } from "@/lib/utils";
import { splitMatches } from "@/lib/inbox/search";
import { formatRelativeTime, type FollowUpOrigin, type ProviderId } from "@/lib/inbox/model";
import { displayDay, minuteOfDay, showTime, toLocalInput } from "@/lib/display-clock";
import { weekdayOfDayKey } from "@/lib/calendar/tz";

/** Small building blocks shared by the Inbox surfaces. */

const subscribeMinute = (notify: () => void) => {
  const timer = window.setInterval(notify, 20_000);
  return () => window.clearInterval(timer);
};

/** Current minute in the browser; 0 while rendering on the server. */
export function useNow(): number {
  return React.useSyncExternalStore(
    subscribeMinute,
    () => Math.floor(Date.now() / 60_000) * 60_000,
    () => 0,
  );
}

export function RelativeTime({ iso, className }: { iso: string; className?: string }) {
  const now = useNow();
  return (
    <time dateTime={iso} title={now ? showTime(iso, { dateStyle: "medium", timeStyle: "short" }) : undefined} className={cn("tabular-nums", className)}>
      {now ? formatRelativeTime(iso, new Date(now)) : ""}
    </time>
  );
}

export function useMediaQuery(query: string): boolean {
  const subscribe = React.useCallback(
    (notify: () => void) => {
      const media = window.matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    [query],
  );
  return React.useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

export function Highlight({ text, terms }: { text: string; terms: string[] }) {
  if (terms.length === 0) return text;
  return splitMatches(text, terms).map((part, index) =>
    part.match ? (
      <mark key={index} className="rounded-[3px] bg-warning-100 text-foreground">
        {part.text}
      </mark>
    ) : (
      part.text
    ),
  );
}

export const PROVIDER_NAMES: Record<ProviderId, string> = { gmail: "Gmail", outlook: "Outlook", dev: "Sample data" };

/** Marks development content wherever it appears. */
export function SampleTag({ className }: { className?: string }) {
  return (
    <span className={cn("shrink-0 rounded-[5px] border border-border-strong px-1 text-2xs font-medium text-muted-foreground", className)}>
      Sample
    </span>
  );
}

const ORIGIN: Record<FollowUpOrigin, { label: string; className: string }> = {
  confirmed: { label: "Confirmed", className: "text-success-700" },
  user: { label: "Added by you", className: "text-muted-foreground" },
  "ai-suggested": { label: "Suggested", className: "text-brand-700" },
};

export function OriginLabel({ origin }: { origin: FollowUpOrigin }) {
  return <span className={cn("font-medium", ORIGIN[origin].className)}>{ORIGIN[origin].label}</span>;
}

/** Common times for snoozing, reminders and scheduled sending. */
export function timePresets(now = new Date()): { label: string; at: Date }[] {
  const day = (offset: number, hour: number) => minuteOfDay(now, offset, hour * 60);
  const toMonday = (8 - weekdayOfDayKey(displayDay(now))) % 7 || 7;
  const hour = Number(toLocalInput(now).slice(11, 13));
  return [
    ...(hour < 16 ? [{ label: "Later today", at: day(0, Math.max(17, hour + 2)) }] : []),
    { label: "Tomorrow morning", at: day(1, 9) },
    { label: "Next Monday", at: day(toMonday, 9) },
  ];
}

export const shortDateTime = (date: Date) =>
  showTime(date, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
