"use client";

import * as React from "react";
import Link from "next/link";
import { RefreshCw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { TodaySnapshot } from "@/lib/server/home/today";

/**
 * Daily briefing — a deterministic, linked summary of the day (always
 * rendered from server data), with an optional AI paragraph generated on
 * demand through the Phase 6 briefing endpoint. The paragraph is cached per
 * facts-hash (30 min) so the page never burns AI budget on reloads.
 */

const BRIEFING_CACHE_KEY = "meetingos:home-briefing:v1";
const CACHE_TTL_MS = 30 * 60_000;

interface CachedBriefing {
  hash: string;
  briefing: string | null;
  generatedAt: string;
}

function hashFacts(snapshot: TodaySnapshot): string {
  const signal = JSON.stringify(snapshot.briefingFacts) + (snapshot.nextMeeting?.meetingRecordId ?? "");
  let hash = 5381;
  for (let i = 0; i < signal.length; i += 1) {
    hash = ((hash << 5) + hash + signal.charCodeAt(i)) | 0;
  }
  return String(hash);
}

export function BriefingCard({ snapshot }: { snapshot: TodaySnapshot }) {
  const facts = snapshot.briefingFacts;
  const hash = React.useMemo(() => hashFacts(snapshot), [snapshot]);
  const [briefing, setBriefing] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [unavailable, setUnavailable] = React.useState(false);
  const [stale, setStale] = React.useState(false);

  // Load the cached paragraph once — only if it matches today's facts.
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(BRIEFING_CACHE_KEY);
      if (!raw) return;
      const cached = JSON.parse(raw) as CachedBriefing;
      const age = Date.now() - new Date(cached.generatedAt).getTime();
      if (cached.hash !== hash) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- cache validation after mount (SSR-safe)
        setStale(true);
        return;
      }
      if (age <= CACHE_TTL_MS) {
        setBriefing(cached.briefing);
      } else {
        setStale(true);
      }
    } catch {
      // No usable cache — the deterministic card stands on its own.
    }
  }, [hash]);

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/ai/briefing", { method: "POST" });
      const data = await response.json();
      if (!data.ok) {
        if (data.code === "ai-unavailable") setUnavailable(true);
        else setMessage(data.message ?? "The request failed.");
        return;
      }
      setBriefing(data.briefing);
      setMessage(data.message);
      setStale(false);
      try {
        window.localStorage.setItem(
          BRIEFING_CACHE_KEY,
          JSON.stringify({ hash, briefing: data.briefing ?? null, generatedAt: new Date().toISOString() } satisfies CachedBriefing),
        );
      } catch {
        // Storage unavailable — no cache this session.
      }
    } catch {
      setMessage("The request was interrupted. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const lines: { label: string; text: string; href: string | null }[] = [];
  if (facts.meetingCount > 0 && facts.firstMeeting) {
    lines.push({
      label: "Next up",
      text: `${facts.firstMeeting.title} at ${facts.firstMeeting.timeLabel} — ${facts.meetingCount} event${facts.meetingCount === 1 ? "" : "s"} today`,
      href: "/home#my-day",
    });
  }
  if (facts.overdue > 0) {
    lines.push({
      label: "Overdue",
      text: `${facts.overdue} commitment${facts.overdue === 1 ? "" : "s"} past due`,
      href: "/home#priorities",
    });
  }
  if (facts.dueToday > 0) {
    lines.push({
      label: "Due today",
      text: `${facts.dueToday} item${facts.dueToday === 1 ? "" : "s"} to close out`,
      href: "/home#priorities",
    });
  }
  if (facts.pendingApprovals > 0) {
    lines.push({
      label: "Approvals",
      text: `${facts.pendingApprovals} decision${facts.pendingApprovals === 1 ? "" : "s"} awaiting your sign-off`,
      href: "/home#attention",
    });
  }
  if (facts.unreadPriority > 0) {
    lines.push({
      label: "Inbox",
      text: `${facts.unreadPriority} priority conversation${facts.unreadPriority === 1 ? "" : "s"} unread`,
      href: "/inbox",
    });
  }
  if (facts.pendingInvitations > 0) {
    lines.push({
      label: "Invites",
      text: `${facts.pendingInvitations} invitation${facts.pendingInvitations === 1 ? "" : "s"} awaiting your response`,
      href: "/calendar",
    });
  }

  return (
    <Card className="overflow-hidden border-brand-200/70 bg-gradient-to-br from-brand-50/60 via-background to-background">
      <CardContent className="px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="flex size-7 items-center justify-center rounded-lg border border-brand-200 bg-background text-brand-600">
              <Sparkles className="size-3.5" aria-hidden="true" />
            </span>
            <p className="text-sm font-semibold text-foreground">Daily briefing</p>
            <span className="text-xs text-subtle-foreground">{snapshot.dateLabel}</span>
          </div>
          <div className="flex items-center gap-2">
            {stale && briefing !== null ? (
              <span className="text-xs text-subtle-foreground">Day changed — refresh for a new AI briefing</span>
            ) : null}
            {!unavailable ? (
              <Button variant="ghost" size="sm" onClick={generate} disabled={busy}>
                <RefreshCw className={cn("size-3.5", busy && "animate-spin")} aria-hidden="true" />
                {briefing ? "Regenerate" : "AI briefing"}
              </Button>
            ) : null}
          </div>
        </div>

        {lines.length > 0 ? (
          <ul className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-2">
            {lines.map((line) => (
              <li key={line.label} className="flex min-w-0 items-baseline gap-2 text-sm">
                <span className="w-[4.5rem] shrink-0 text-right text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
                  {line.label}
                </span>
                {line.href ? (
                  <Link href={line.href} className="min-w-0 flex-1 truncate text-foreground underline-offset-4 hover:text-brand-700 hover:underline">
                    {line.text}
                  </Link>
                ) : (
                  <span className="min-w-0 flex-1 truncate text-foreground">{line.text}</span>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">
            Nothing scheduled, unread, or owed today — a quiet day. Enjoy the focus.
          </p>
        )}

        {briefing ? (
          <div className="mt-4 rounded-xl border bg-background/80 p-4">
            <p className="text-sm leading-relaxed text-foreground">{briefing}</p>
            <p className="mt-2 text-[11px] text-subtle-foreground">
              AI-generated from your authorized records · always verify specifics in the linked sources
            </p>
          </div>
        ) : null}
        {message && !briefing ? <p className="mt-3 text-sm text-muted-foreground">{message}</p> : null}
        {unavailable ? (
          <p className="mt-3 text-sm text-subtle-foreground">
            AI is not configured on this server — the summary above is computed directly from your data.
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
}
