"use client";

import * as React from "react";
import { adoptChatPrefs } from "@/lib/communicate/chat-prefs";
import { setDisplayClock } from "@/lib/display-clock";
import { defaultHomeLayout, readHomeLayout, type HomeLayout } from "@/lib/home-layout";
import { adoptMeetingPreferences } from "@/lib/meetings/preferences";
import type { AccountPrefs, AccountPrefsPatch, StartPage } from "@/lib/settings/model";
import { saveToAccount, setSignedIn } from "@/lib/settings/sync";
import { adoptDisplay, readStoredDisplay } from "@/lib/theme";

export * from "@/lib/home-layout";

/**
 * Preferences of the signed-in person. They belong to the account (table
 * AccountPreference) and arrive with the page; a change shows at once and is
 * saved in the background. Without an account (onboarding before the first
 * page, guests) they live in this browser only.
 */

export interface Preferences {
  timeFormat: "12h" | "24h";
  weekStart: "sunday" | "monday";
  startPage: StartPage;
  homeLayout: HomeLayout;
}

export const defaultPreferences: Preferences = { timeFormat: "12h", weekStart: "monday", startPage: "home", homeLayout: defaultHomeLayout };

/** Where preferences were kept before accounts had them. */
const OLD_KEY = "meetingos:preferences:v1";
const oldOnes = (): Partial<Preferences> | null => {
  try {
    const raw = window.localStorage.getItem(OLD_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw) as Record<string, unknown>;
    return {
      ...(stored.timeFormat === "24h" || stored.timeFormat === "12h" ? { timeFormat: stored.timeFormat } : {}),
      ...(stored.weekStart === "sunday" || stored.weekStart === "monday" ? { weekStart: stored.weekStart } : {}),
      ...(stored.homeLayout ? { homeLayout: readHomeLayout(stored.homeLayout) } : {}),
    };
  } catch {
    return null;
  }
};
const forgetOld = () => {
  try {
    window.localStorage.removeItem(OLD_KEY);
  } catch {
    // Nothing to forget, then.
  }
};

interface PreferencesContextValue {
  preferences: Preferences;
  /** True once the preferences are the person's own and not the usual ones. */
  hydrated: boolean;
  update: (patch: Partial<Preferences>) => void;
  updateHomeLayout: (patch: Partial<HomeLayout>) => void;
}

const PreferencesContext = React.createContext<PreferencesContextValue | null>(null);

const pick = ({ timeFormat, weekStart, startPage, homeLayout }: Preferences): Preferences => ({ timeFormat, weekStart, startPage, homeLayout });

export function PreferencesProvider({ account, timeZone = null, children }: { /** From the server; leave out where nobody is signed in. */ account?: { saved: boolean; preferences: AccountPrefs } | null; /** The account's own zone, null until it has chosen one. */ timeZone?: string | null; children: React.ReactNode }) {
  const [preferences, setPreferences] = React.useState<Preferences>(() => (account ? pick(account.preferences) : defaultPreferences));
  const [hydrated, setHydrated] = React.useState(Boolean(account?.saved));
  const first = React.useRef(account);
  // Before the children render, so no page shows a time by another clock first.
  setDisplayClock(timeZone, account ? preferences.timeFormat : null);

  React.useEffect(() => {
    const from = first.current;
    setSignedIn(Boolean(from));
    if (from?.saved) {
      adoptDisplay(from.preferences);
      adoptMeetingPreferences(from.preferences.meeting);
      adoptChatPrefs(from.preferences.chat);
      forgetOld();
      return () => setSignedIn(false);
    }
    // The first visit since accounts keep preferences: this browser hands over what it had.
    const old = oldOnes();
    if (from) {
      const handOver: AccountPrefsPatch = { ...old, ...readStoredDisplay(), meeting: adoptMeetingPreferences(null), chat: adoptChatPrefs(null) };
      saveToAccount(handOver, 0, true);
    }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the browser's own copy is only readable after mount
    if (old) setPreferences((current) => ({ ...current, ...old }));
    setHydrated(true);
    return () => setSignedIn(false);
  }, []);

  const update = React.useCallback((patch: Partial<Preferences>) => {
    setPreferences((current) => ({ ...current, ...patch }));
    saveToAccount(patch);
  }, []);

  const updateHomeLayout = React.useCallback((patch: Partial<HomeLayout>) => {
    setPreferences((current) => ({ ...current, homeLayout: { ...current.homeLayout, ...patch } }));
    saveToAccount({ homeLayout: patch });
  }, []);

  const value = React.useMemo(() => ({ preferences, hydrated, update, updateHomeLayout }), [preferences, hydrated, update, updateHomeLayout]);
  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = React.useContext(PreferencesContext);
  if (!context) throw new Error("usePreferences must be used within <PreferencesProvider>");
  return context;
}
