"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { adoptTimeZoneAction } from "@/app/(app)/calendar/actions";
import { useChat, useChatClient } from "@/components/communicate/chat-provider";
import { useAccount } from "@/lib/account-context";
import { browserTimeZone } from "@/lib/calendar/tz";
import { homeClock, type HomeClock } from "@/lib/home/clock";
import type { HomeData, HomeFrame, HomePromises, HomeReply, Part, PartName } from "@/lib/home/model";
import { PART_NAMES } from "@/lib/home/model";
import { usePreferences } from "@/lib/preferences";

/**
 * The data behind Home in the browser. The page streams every part as a
 * promise; from then on parts are fetched again one by one, when something
 * says they changed. A part that fails to refresh keeps what it showed.
 */

interface HomeState {
  frame: HomeFrame;
  parts: HomePromises;
  fresh: HomeReply;
  /** Moves every twenty seconds, starting from the server's clock. */
  now: number;
  clock: HomeClock;
  refreshing: boolean;
  /** The last refresh didn't get through. */
  stale: boolean;
  refresh: (names?: readonly PartName[]) => Promise<void>;
}

const HomeContext = React.createContext<HomeState | null>(null);

export function useHome(): HomeState {
  const value = React.useContext(HomeContext);
  if (!value) throw new Error("useHome must be used within <HomeProvider>");
  return value;
}

/** Waits for a part the first time; after that it is there. */
export function usePart<K extends PartName>(name: K): Part<HomeData[K]> {
  const { parts, fresh } = useHome();
  const newer = fresh[name];
  return newer ?? React.use(parts[name]);
}

const TICK_MS = 20_000;
const STALE_MS = 60_000;
const SAFETY_MS = 180_000;
/** News in a burst leads to one request, and at most one every four seconds. */
const SETTLE_MS = 800;
const PAUSE_MS = 4_000;
const NEWS: readonly PartName[] = ["focus", "messages"];

export function HomeProvider({ frame, parts, children }: { frame: HomeFrame; parts: HomePromises; children: React.ReactNode }) {
  const router = useRouter();
  const account = useAccount();
  const { preferences } = usePreferences();
  const organizationId = account?.activeOrganization.organizationId;

  // Refreshed parts belong to the page they were loaded for. A new page, after
  // switching the organization for example, starts again from its own.
  const [later, setLater] = React.useState<{ of: HomePromises; data: HomeReply }>({ of: parts, data: {} });
  const [now, setNow] = React.useState(() => Date.parse(frame.nowIso));
  const [busy, setBusy] = React.useState(0);
  const [stale, setStale] = React.useState(false);
  const request = React.useRef(0);
  const latest = React.useRef<Partial<Record<PartName, number>>>({});
  const loadedAt = React.useRef(0);

  const refresh = React.useCallback(
    async (names: readonly PartName[] = PART_NAMES) => {
      const id = ++request.current;
      for (const name of names) latest.current[name] = id;
      if (names.length === PART_NAMES.length) loadedAt.current = Date.now();
      setBusy((count) => count + 1);
      const answer = (await fetch(`/api/home?parts=${names.join(",")}`)
        .then((response) => (response.ok ? response.json() : null))
        .catch(() => null)) as { ok: boolean; organizationId: string; parts: HomeReply } | null;
      setBusy((count) => count - 1);
      if (!answer?.ok) return setStale(true);
      // Another tab switched the organization: this page is about the old one.
      if (organizationId && answer.organizationId !== organizationId) return router.refresh();
      const good = Object.fromEntries(Object.entries(answer.parts).filter(([name, part]) => part.ok && latest.current[name as PartName] === id)) as HomeReply;
      setStale(Object.values(answer.parts).some((part) => !part.ok));
      setNow(Date.now());
      setLater((current) => ({ of: parts, data: { ...(current.of === parts ? current.data : {}), ...good } }));
    },
    [organizationId, parts, router],
  );

  React.useEffect(() => {
    const tick = window.setInterval(() => setNow(Date.now()), TICK_MS);
    return () => window.clearInterval(tick);
  }, []);

  useNews(
    refresh,
    // News for a hidden page: it is old when the person comes back.
    React.useCallback(() => void (loadedAt.current = 0), []),
  );

  // Coming back to the page, and a slow round as a safety net.
  React.useEffect(() => {
    // A page restored by the Back button can be old; a new one is not.
    const age = Date.now() - Date.parse(frame.nowIso);
    loadedAt.current = Date.now() - age;
    const check = (limit: number) => {
      if (document.visibilityState !== "visible") return;
      setNow(Date.now());
      if (Date.now() - loadedAt.current > limit) void refresh();
    };
    if (age > STALE_MS) check(STALE_MS);
    const back = () => check(STALE_MS);
    const round = window.setInterval(() => check(SAFETY_MS), 30_000);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      window.clearInterval(round);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [frame.nowIso, refresh]);

  // A new account has no time zone yet. Until it has one, every hour is a guess.
  React.useEffect(() => {
    if (frame.timeZoneSet) return;
    void adoptTimeZoneAction(browserTimeZone()).then((result) => result.ok && router.refresh(), () => undefined);
  }, [frame.timeZoneSet, router]);

  const hour12 = preferences.timeFormat === "12h";
  const minute = Math.floor(now / 60_000);
  const clock = React.useMemo(() => homeClock(frame.timeZone, hour12, minute * 60_000), [frame.timeZone, hour12, minute]);
  const fresh = later.of === parts ? later.data : NOTHING;
  const value = React.useMemo(() => ({ frame, parts, fresh, now, clock, refreshing: busy > 0, stale, refresh }), [frame, parts, fresh, now, clock, busy, stale, refresh]);
  return <HomeContext.Provider value={value}>{children}</HomeContext.Provider>;
}
const NOTHING: HomeReply = {};

/** Live news from Communicate, over the connection the shell already has. */
function useNews(refresh: (names: readonly PartName[]) => Promise<void>, missed: () => void) {
  const client = useChatClient();
  const me = useChat((chat) => chat.me);
  // Without a live connection the client asks regularly, and its counts change.
  const counts = useChat((chat) => (chat.me ? `${chat.badge.unread}:${chat.badge.mentions}:${chat.badge.threads}` : ""));
  const timer = React.useRef<number | null>(null);
  const last = React.useRef(0);
  const seen = React.useRef("");

  const news = React.useCallback(() => {
    if (timer.current !== null) return;
    const wait = Math.max(SETTLE_MS, last.current + PAUSE_MS - Date.now());
    timer.current = window.setTimeout(() => {
      timer.current = null;
      last.current = Date.now();
      if (document.visibilityState === "visible") void refresh(NEWS);
      else missed();
    }, wait);
  }, [missed, refresh]);

  React.useEffect(
    () =>
      client.onEvent((event) => {
        if (event.k === "conv" || event.k === "gone" || event.k === "list" || event.k === "notify" || event.k === "call" || (event.k === "read" && event.u === me)) news();
      }),
    [client, me, news],
  );
  React.useEffect(() => {
    // The first counts belong to what the page already shows.
    if (seen.current && counts && seen.current !== counts) news();
    seen.current = counts;
  }, [counts, news]);
  React.useEffect(
    () => () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
    },
    [],
  );
}

/** Asks again the moment something on the page ends: a meeting, or the day. */
export function useRefreshAt(at: string | null | undefined) {
  const { refresh } = useHome();
  React.useEffect(() => {
    if (!at) return;
    const wait = Date.parse(at) - Date.now() + 1_000;
    if (wait <= 0 || wait > 2_000_000_000) return;
    const timer = window.setTimeout(() => void refresh(), wait);
    return () => window.clearTimeout(timer);
  }, [at, refresh]);
}
