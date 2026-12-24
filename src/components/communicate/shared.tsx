"use client";

import * as React from "react";
import { Hash, Lock, Megaphone, Users } from "lucide-react";
import { useChat } from "@/components/communicate/chat-provider";
import { useNow } from "@/components/inbox/shared";
import { Avatar } from "@/components/ui/avatar";
import type { ConversationSummary, PresenceState } from "@/lib/communicate/model";
import { daysAway, displayDay, displayYear, showTime } from "@/lib/display-clock";
import { usePreferences } from "@/lib/preferences";
import { cn } from "@/lib/utils";

/* ─── Time ────────────────────────────────────────────────────────────────── */

export function useClock() {
  const { preferences } = usePreferences();
  const hour12 = preferences.timeFormat === "12h";
  return React.useMemo(() => {
    const time = { hour: "numeric", minute: "2-digit", hour12 } as const;
    return {
      time: (iso: string) => showTime(iso, time),
      full: (iso: string) => showTime(iso, { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12 }),
    };
  }, [hour12]);
}

export const sameDay = (a: string, b: string) => displayDay(a) === displayDay(b);

export function dayName(iso: string, now: number): string {
  const today = now || Date.parse(iso);
  const days = -daysAway(iso, today);
  if (days === 0) return "Today";
  if (days === 1) return "Yesterday";
  return showTime(iso, { weekday: days < 7 ? "long" : "short", ...(days < 7 ? {} : { day: "numeric", month: "long" }), ...(displayYear(iso) === displayYear(today) ? {} : { year: "numeric" }) });
}

/** "14:05" today, then the weekday, then the date. */
export function ListTime({ iso, className }: { iso: string; className?: string }) {
  const now = useNow();
  const clock = useClock();
  const days = now ? -daysAway(iso, now) : 0;
  const text = !now ? "" : days === 0 ? clock.time(iso) : days < 7 ? showTime(iso, { weekday: "short" }) : showTime(iso, { day: "numeric", month: "short" });
  return <time dateTime={iso} title={now ? clock.full(iso) : undefined} className={cn("tabular-nums", className)}>{text}</time>;
}

/* ─── People ──────────────────────────────────────────────────────────────── */

export const PRESENCE_LABEL: Record<PresenceState, string> = { online: "Online", away: "Away", dnd: "Do not disturb", "in-call": "In a call", "in-meeting": "In a meeting", offline: "Offline" };

/** Shape as well as colour: a ring for offline, a bar for do not disturb. */
export function PresenceDot({ state, className }: { state: PresenceState; className?: string }) {
  return (
    <span
      role="img"
      aria-label={PRESENCE_LABEL[state]}
      className={cn(
        "flex size-2.5 shrink-0 items-center justify-center rounded-full",
        state === "online" && "bg-success-500",
        state === "away" && "border-2 border-warning-500 bg-background",
        (state === "dnd" || state === "in-call" || state === "in-meeting") && "bg-danger-600",
        state === "offline" && "border-2 border-subtle-foreground bg-background",
        className,
      )}
    >
      {state === "dnd" ? <span className="h-0.5 w-1.5 rounded-full bg-white" /> : null}
    </span>
  );
}

export function PersonAvatar({ id, name, size = "md", presence = true, className }: { id: string | null; name: string; size?: "xs" | "sm" | "md" | "lg" | "xl"; presence?: boolean; className?: string }) {
  const state = useChat((chat) => (id ? chat.presence[id]?.state : undefined));
  const photo = useChat((chat) => (id ? chat.presence[id]?.photo : null));
  return (
    <span className={cn("relative inline-flex shrink-0", className)}>
      <Avatar name={name} src={photo ?? undefined} size={size} aria-hidden="true" />
      {presence && state ? <PresenceDot state={state} className="absolute -bottom-0.5 -right-0.5 box-content ring-2 ring-background" /> : null}
    </span>
  );
}

export function GuestTag({ company, className }: { company?: string; className?: string }) {
  return <span className={cn("shrink-0 rounded-[5px] bg-warning-100 px-1.5 text-2xs font-medium text-warning-700", className)}>{company ? `Guest, ${company}` : "Guest"}</span>;
}

export const ChannelIcon = ({ visibility, category, className }: { visibility: string; category?: string; className?: string }) => {
  const Icon = visibility === "private" ? Lock : category === "announcement" ? Megaphone : Hash;
  return <Icon className={cn("size-4 shrink-0", className)} strokeWidth={1.8} aria-hidden="true" />;
};

export function ConversationMark({ item, size = "md" }: { item: Pick<ConversationSummary, "kind" | "visibility" | "category" | "people" | "imageUrl" | "title">; size?: "sm" | "md" | "lg" }) {
  const box = { sm: "size-7", md: "size-8", lg: "size-10" }[size];
  const [broken, setBroken] = React.useState<string | null>(null);
  // eslint-disable-next-line @next/next/no-img-element -- private file behind a short-lived redirect
  if (item.imageUrl && broken !== item.imageUrl) return <img src={item.imageUrl} alt="" onError={() => setBroken(item.imageUrl)} className={cn(box, "shrink-0 rounded-lg bg-surface-strong object-cover")} />;
  if (item.kind === "direct") return <PersonAvatar id={item.people[0]?.id ?? null} name={item.people[0]?.name ?? item.title} size={size} />;
  return (
    <span className={cn(box, "flex shrink-0 items-center justify-center rounded-lg bg-surface-strong text-muted-foreground")}>
      {item.kind === "group" ? <Users className="size-4" strokeWidth={1.8} aria-hidden="true" /> : <ChannelIcon visibility={item.visibility} category={item.category} />}
    </span>
  );
}

export const nameOfConversation = (item: { kind: string; title: string }) => (item.kind === "channel" ? `#${item.title}` : item.title);

/* ─── Small things ────────────────────────────────────────────────────────── */

export const iconButton =
  "inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-strong hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 disabled:pointer-events-none disabled:opacity-40 aria-pressed:bg-surface-strong aria-pressed:text-foreground md:size-8 [&_svg]:size-[18px]";

/** The strip above a pane. */
export const paneHeader = "flex h-12 shrink-0 items-center gap-2 border-b px-3 md:px-4";

export function useCoarsePointer(): boolean {
  return React.useSyncExternalStore(
    (notify) => {
      const media = window.matchMedia("(pointer: coarse)");
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    () => window.matchMedia("(pointer: coarse)").matches,
    () => false,
  );
}

export const conversationHref = (id: string, extra: { message?: string; thread?: string | null } = {}) => {
  const query = new URLSearchParams();
  if (extra.thread) query.set("thread", extra.thread);
  if (extra.message) query.set("message", extra.message);
  return `/communicate/${id}${query.size ? `?${query}` : ""}`;
};
