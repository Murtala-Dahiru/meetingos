"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { RefreshCw, Settings2, Sparkles } from "lucide-react";
import { useChat } from "@/components/communicate/chat-provider";
import { PRESENCE_LABEL, PresenceDot } from "@/components/communicate/shared";
import { ActivitySections } from "@/components/home/activity";
import { TodaySection } from "@/components/home/day-ribbon";
import { DaySummary } from "@/components/home/day-summary";
import { InsightsSection } from "@/components/home/insights-panel";
import { MessagesSection } from "@/components/home/messages-panel";
import { NeedsYou, type NeedsYouView } from "@/components/home/needs-you";
import { NextMeetingSection } from "@/components/home/next-meeting-card";
import { HomeDialogs, QuickActions, RescheduleDialog, type HomeDialog } from "@/components/home/quick-actions";
import { useHomeActions } from "@/components/home/use-actions";
import { HomeProvider, useHome, usePart } from "@/components/home/use-home";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { useAccount } from "@/lib/account-context";
import type { Commitment, HomeFrame, HomePromises } from "@/lib/home/model";
import type { HubData } from "@/lib/meetings/hub";
import { usePreferences, type HomeSectionId } from "@/lib/preferences";
import { cn } from "@/lib/utils";

/**
 * Home: what matters now, what comes next, what is going on, and the way to
 * act on each. The left column is the work (what needs the user, today), the
 * right one the signals (next meeting, messages, a few facts), and below them
 * what surrounds the day. Every section loads, refreshes and fails alone.
 */

const AICommandBar = dynamic(() => import("@/components/home/ai-command-bar").then((module) => module.AICommandBar));
const FocusView = dynamic(() => import("@/components/home/focus-view").then((module) => module.FocusView));
const HomeCustomize = dynamic(() => import("@/components/home/home-customize").then((module) => module.HomeCustomize));

export function HomeView({ frame, parts, templates }: { frame: HomeFrame; parts: HomePromises; templates: HubData["templates"] }) {
  return (
    <HomeProvider frame={frame} parts={parts}>
      <Home templates={templates} />
    </HomeProvider>
  );
}

function Home({ templates }: { templates: HubData["templates"] }) {
  const { preferences } = usePreferences();
  const layout = preferences.homeLayout;
  const personal = useAccount()?.activeOrganization.personal ?? true;
  const actions = useHomeActions();
  const [dialog, setDialog] = React.useState<HomeDialog | "ask" | "customize">(null);
  const [chosen, setView] = React.useState<NeedsYouView | null>(null);
  const [focusOn, setFocusOn] = React.useState<Commitment | null>(null);
  const [moving, setMoving] = React.useState<Commitment | null>(null);
  const close = () => setDialog(null);

  // "/" asks, unless the person is typing or something is open.
  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "/" || event.metaKey || event.ctrlKey || event.altKey || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog], [role=menu]")) return;
      event.preventDefault();
      setDialog("ask");
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const shows = (id: HomeSectionId) => !layout.hidden.includes(id);
  const visible = layout.order.filter(shows);
  const below = visible.filter((id) => id === "people" || id === "outcomes" || (id === "organization" && !personal));
  // On tablets these two stand side by side; alone, one takes the row.
  const side = visible.filter((id) => id === "messages" || id === "insights");

  return (
    <div data-density={layout.density} className="group/home mx-auto w-full max-w-[1320px] px-4 pb-16 pt-5 sm:px-6 lg:px-10 lg:pt-7">
      <Header summary={shows("summary")} onAsk={() => setDialog("ask")} onCustomize={() => setDialog("customize")} />
      <div className="mt-5">
        <QuickActions onOpen={setDialog} />
      </div>

      <div className="mt-8 grid grid-cols-1 gap-x-12 gap-y-9 group-data-[density=compact]/home:mt-6 group-data-[density=compact]/home:gap-y-7 md:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_352px]">
        {/* Below desktop width the columns dissolve and the sections follow their order. */}
        <div className="contents min-w-0 lg:block lg:space-y-9">
          <NeedsYou
            className="order-1 min-w-0 md:col-span-2"
            view={chosen ?? layout.needsYou}
            onView={setView}
            onAdd={() => setDialog("commitment")}
            actions={actions}
            onFocus={setFocusOn}
            onReschedule={setMoving}
          />
          <TodaySection className="order-3 min-w-0 md:col-span-2" />
        </div>
        <div className="contents min-w-0 lg:block lg:space-y-9">
          <NextMeetingSection onSchedule={() => setDialog("schedule")} />
          {side.map((id) => {
            const place = cn("order-4 min-w-0", side.length === 1 && "md:col-span-2");
            return id === "messages" ? <MessagesSection key={id} className={place} onMessage={() => setDialog("message")} /> : <InsightsSection key={id} className={place} actions={actions} />;
          })}
        </div>
      </div>
      <div className="mt-10">
        <ActivitySections show={below} />
      </div>

      <HomeDialogs open={dialog === "ask" || dialog === "customize" ? null : dialog} onClose={close} templates={templates} />
      {dialog === "ask" ? <AICommandBar onClose={close} /> : null}
      {dialog === "customize" ? <HomeCustomize onClose={close} /> : null}
      {moving ? <RescheduleDialog item={moving} onClose={() => setMoving(null)} onSave={(dueAt) => actions.change(moving.key, "reschedule", { dueAt })} /> : null}
      {focusOn ? (
        <FocusView
          item={focusOn}
          busy={actions.busy.has(focusOn.key)}
          onExit={() => setFocusOn(null)}
          onComplete={async () => {
            if (await actions.complete(focusOn.key, focusOn.title)) setFocusOn(null);
          }}
        />
      ) : null}
      <React.Suspense fallback={null}>
        <StartInFocus onStart={setFocusOn} />
      </React.Suspense>
    </div>
  );
}

function greeting(hour: number): string {
  if (hour < 4) return "Hello";
  if (hour < 12) return "Good morning";
  return hour < 18 ? "Good afternoon" : "Good evening";
}

function Header({ summary, onAsk, onCustomize }: { summary: boolean; onAsk: () => void; onCustomize: () => void }) {
  const { frame, clock, refreshing, stale, refresh } = useHome();
  const account = useAccount();
  const organization = account && !account.activeOrganization.personal ? account.activeOrganization.name : null;
  const presence = useChat((chat) => (chat.me ? chat.presence[chat.me]?.state : undefined));
  const firstName = account?.name.trim().split(/\s+/)[0] ?? "";
  return (
    <header>
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 text-[13px] leading-5 text-muted-foreground">
            <span>
              {clock.dateLabel}
              {organization ? `, ${organization}` : ""}
            </span>
            {/* Being available is the normal state; anything else is worth a reminder. */}
            {presence && presence !== "online" && presence !== "offline" ? (
              <span className="flex items-center gap-1.5">
                <PresenceDot state={presence} className="size-2" /> {PRESENCE_LABEL[presence]}
              </span>
            ) : null}
          </p>
          <h1 className="mt-0.5 break-words text-[30px] font-semibold leading-9 tracking-[-0.028em] text-foreground max-sm:text-title-2">
            {greeting(clock.hour)}
            {firstName ? `, ${firstName}` : ""}
          </h1>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 max-sm:-mr-2">
          {frame.aiConfigured ? (
            <Tooltip content="Ask MeetingOS ( / )">
              <Button variant="ghost" size="icon-sm" className="max-sm:size-11" onClick={onAsk} aria-label="Ask MeetingOS">
                <Sparkles aria-hidden="true" />
              </Button>
            </Tooltip>
          ) : null}
          <Tooltip content="Customize Home">
            <Button variant="ghost" size="icon-sm" className="max-sm:size-11" onClick={onCustomize} aria-label="Customize Home">
              <Settings2 aria-hidden="true" />
            </Button>
          </Tooltip>
          <Tooltip content="Refresh">
            <Button variant="ghost" size="icon-sm" className="max-sm:size-11" onClick={() => void refresh()} disabled={refreshing} aria-label="Refresh">
              <RefreshCw className={cn(refreshing && "animate-spin motion-reduce:animate-none")} aria-hidden="true" />
            </Button>
          </Tooltip>
        </div>
      </div>
      {summary ? <DaySummary /> : null}
      {stale ? (
        <p role="status" className="mt-2 text-[13px] text-warning-700">
          Home couldn’t be brought up to date. It shows what was here before.
        </p>
      ) : null}
    </header>
  );
}

/** For those who chose to start in focus: opens the first commitment, once per visit. */
function StartInFocus({ onStart }: { onStart: (item: Commitment) => void }) {
  const { preferences, hydrated } = usePreferences();
  const focus = usePart("focus");
  const decided = React.useRef(false);
  React.useEffect(() => {
    if (!hydrated || decided.current) return;
    decided.current = true;
    if (preferences.homeLayout.defaultView !== "focus" || !focus.ok) return;
    const first = focus.data.items.find((item) => item.commitment?.can.complete)?.commitment ?? focus.data.commitments.find((item) => item.can.complete && item.group !== "others");
    if (first) onStart(first);
  }, [focus, hydrated, onStart, preferences.homeLayout.defaultView]);
  return null;
}
