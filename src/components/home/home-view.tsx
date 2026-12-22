"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, Crosshair, RefreshCw } from "lucide-react";
import { BriefingCard } from "@/components/home/briefing-card";
import { NextMeetingCard } from "@/components/home/next-meeting-card";
import { MyDayTimeline } from "@/components/home/my-day-timeline";
import { PrioritiesPanel } from "@/components/home/priorities-panel";
import { AttentionPanel } from "@/components/home/attention-panel";
import { QuickActions } from "@/components/home/quick-actions";
import { AICommandBar, AICommandTrigger } from "@/components/home/ai-command-bar";
import { FocusView } from "@/components/home/focus-view";
import { HomeCustomize } from "@/components/home/home-customize";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { usePreferences, type PriorityFilter } from "@/lib/preferences";
import { cn } from "@/lib/utils";
import type { TodaySnapshot } from "@/lib/server/home/today";
import type { PriorityItem } from "@/lib/server/home/priorities";

/**
 * Home & Today — the intelligent daily command center. Server-rendered from
 * one permission-aware snapshot; client refreshes after mutations and on
 * window refocus. Sections honor the device's layout preferences.
 */

function greetingFor(hour: number): string {
  if (hour < 5) return "Working late";
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

export function HomeView({ initialSnapshot }: { initialSnapshot: TodaySnapshot }) {
  const { preferences, hydrated, updateHomeLayout } = usePreferences();
  const layout = preferences.homeLayout;

  const [snapshot, setSnapshot] = React.useState(initialSnapshot);
  const [refreshing, setRefreshing] = React.useState(false);
  const [priorityFilter, setPriorityFilter] = React.useState<PriorityFilter>("today");
  const [customizeOpen, setCustomizeOpen] = React.useState(false);
  const [commandOpen, setCommandOpen] = React.useState(false);
  const [focusItem, setFocusItem] = React.useState<PriorityItem | null>(null);
  const [completing, setCompleting] = React.useState(false);
  const [focusAutoChosen, setFocusAutoChosen] = React.useState(false);
  const [now, setNow] = React.useState<Date | null>(null);
  const lastRefreshRef = React.useRef(0);

  // The greeting clock renders after mount so server and client markup agree.
  React.useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate the clock after mount (SSR-safe)
    setNow(new Date());
    lastRefreshRef.current = Date.now();
    const timer = window.setInterval(() => setNow(new Date()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Apply the saved default filter once preferences hydrate.
  React.useEffect(() => {
    if (!hydrated) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- apply stored preference after hydration (SSR-safe)
    setPriorityFilter(layout.defaultPriorityFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on hydration
  }, [hydrated]);

  // Default view: open straight into focus on the first actionable priority.
  React.useEffect(() => {
    if (!hydrated || focusAutoChosen) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time default-view decision after hydration (SSR-safe)
    setFocusAutoChosen(true);
    if (layout.defaultView !== "focus") return;
    const candidate =
      snapshot.priorities.find((item) => item.category === "overdue" && item.canComplete) ??
      snapshot.priorities.find((item) => item.category === "today" && item.canComplete) ??
      snapshot.priorities.find((item) => item.canComplete);
    if (candidate) setFocusItem(candidate);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on hydration
  }, [hydrated, focusAutoChosen]);

  const refresh = React.useCallback(async () => {
    setRefreshing(true);
    try {
      const response = await fetch("/api/home/today");
      const data = await response.json();
      if (data.ok) {
        setSnapshot(data.snapshot);
        lastRefreshRef.current = Date.now();
      }
    } catch {
      // Keep the current snapshot — the next interaction will retry.
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Background refresh on window refocus (at most once a minute).
  React.useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastRefreshRef.current > 60_000) void refresh();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refresh]);

  // "/" opens the AI command bar (when not typing in a field).
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      event.preventDefault();
      setCommandOpen(true);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const completeFocusItem = async () => {
    if (!focusItem) return;
    setCompleting(true);
    try {
      await fetch(`/api/home/priorities/${encodeURIComponent(focusItem.key)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "complete" }),
      });
      await refresh();
      setFocusItem(null);
    } finally {
      setCompleting(false);
    }
  };

  const firstName = preferences.profile.name.trim().split(/\s+/)[0] ?? "";
  const title = now
    ? `${greetingFor(now.getHours())}${firstName ? `, ${firstName}` : ""}`
    : `Welcome back${firstName ? `, ${firstName}` : ""}`;

  const sections: Record<string, React.ReactNode> = {
    briefing: <BriefingCard key="briefing" snapshot={snapshot} />,
    "next-meeting": <NextMeetingCard key="next-meeting" meeting={snapshot.nextMeeting} />,
    "my-day": <MyDayTimeline key="my-day" day={snapshot.day} timeZone={snapshot.timeZone} />,
    priorities: (
      <PrioritiesPanel
        key="priorities"
        items={snapshot.priorities}
        counts={snapshot.priorityCounts}
        timeZone={snapshot.timeZone}
        defaultFilter={priorityFilter}
        onFilterChange={(filter) => {
          setPriorityFilter(filter);
          updateHomeLayout({ defaultPriorityFilter: filter });
        }}
        onChanged={refresh}
        onStartFocus={setFocusItem}
      />
    ),
    attention: <AttentionPanel key="attention" items={snapshot.attention} timeZone={snapshot.timeZone} />,
  };

  const focusCandidate =
    snapshot.priorities.find((item) => item.category === "overdue" && item.canComplete) ??
    snapshot.priorities.find((item) => item.category === "today" && item.canComplete) ??
    snapshot.priorities.find((item) => item.canComplete);

  return (
    <div className="mx-auto w-full max-w-7xl px-4 pb-14 pt-6 sm:px-6 lg:px-8">
      {/* Greeting header */}
      <header className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">{title}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
            <span>{snapshot.dateLabel}</span>
            <span aria-hidden="true">·</span>
            <span className="text-subtle-foreground">{snapshot.timeZone}</span>
            {snapshot.workspace.organizationName ? (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-subtle-foreground">{snapshot.workspace.organizationName}</span>
              </>
            ) : null}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <AICommandTrigger onOpen={() => setCommandOpen(true)} />
          <HomeCustomize open={customizeOpen} onOpenChange={setCustomizeOpen} />
          <Button variant="ghost" size="sm" onClick={() => void refresh()} disabled={refreshing} aria-label="Refresh">
            <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} aria-hidden="true" />
          </Button>
        </div>
      </header>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        {/* Main column — ordered sections */}
        <div className="min-w-0 space-y-6 lg:col-span-2">
          {layout.order
            .filter((id) => !layout.hidden.includes(id))
            .map((id) => sections[id])
            .filter(Boolean)}
        </div>

        {/* Right rail */}
        <aside className="space-y-4">
          <QuickActions onFollowUpCreated={() => void refresh()} />

          {focusCandidate && !focusItem ? (
            <Card className="border-brand-200/70 bg-brand-50/40">
              <CardContent className="pt-5">
                <p className="text-sm font-medium text-foreground">Need a place to start?</p>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                  {focusCandidate.category === "overdue" ? "Overdue" : "Due today"}: {focusCandidate.title}
                </p>
                <Button variant="primary" size="sm" className="mt-3 w-full" onClick={() => setFocusItem(focusCandidate)}>
                  <Crosshair className="size-3.5" aria-hidden="true" />
                  Start focus
                </Button>
              </CardContent>
            </Card>
          ) : null}

          {snapshot.inbox ? (
            <Card>
              <CardHeader className="flex-row items-center justify-between space-y-0">
                <CardTitle>Inbox</CardTitle>
                <Link href="/inbox" className="inline-flex items-center gap-1 text-xs font-medium text-subtle-foreground underline-offset-4 hover:text-brand-700 hover:underline">
                  Open
                  <ArrowRight className="size-3" aria-hidden="true" />
                </Link>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <p className="text-lg font-semibold tabular-nums text-foreground">{snapshot.inbox.unreadCount}</p>
                    <p className="text-[11px] text-muted-foreground">unread</p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold tabular-nums text-foreground">{snapshot.inbox.priorityCount}</p>
                    <p className="text-[11px] text-muted-foreground">priority</p>
                  </div>
                  <div>
                    <p className="text-lg font-semibold tabular-nums text-foreground">
                      {snapshot.inbox.openFollowUps + snapshot.inbox.suggestedFollowUps}
                    </p>
                    <p className="text-[11px] text-muted-foreground">follow-ups</p>
                  </div>
                </div>
                <p className="mt-3 text-[11px] text-subtle-foreground">
                  {snapshot.inbox.accountsConnected > 0
                    ? "Development mailbox connected — sample data is labeled Dev."
                    : "No mailbox connected yet."}
                </p>
              </CardContent>
            </Card>
          ) : null}
        </aside>
      </div>

      {/* Overlays */}
      <AICommandBar open={commandOpen} onOpenChange={setCommandOpen} />
      {focusItem ? (
        <FocusView
          item={focusItem}
          timeZone={snapshot.timeZone}
          onExit={() => setFocusItem(null)}
          onComplete={() => void completeFocusItem()}
          completing={completing}
        />
      ) : null}
    </div>
  );
}
