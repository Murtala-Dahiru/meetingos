"use client";

import * as React from "react";

/**
 * Workspace preferences (profile, workspace, display settings) for the
 * authenticated app. In Phase 1 these persist to localStorage on this device —
 * an honest, clearly-scoped stand-in until the organization module provides a
 * backend. Both the onboarding wizard and the settings pages read and write
 * through this provider.
 */

export interface Profile {
  name: string;
  email: string;
  role: string;
  timezone: string;
}

export interface WorkspaceInfo {
  name: string;
  kind: "personal" | "organization";
  /** Organization type ("Company", "Team within a company", …). */
  type: string;
}

export interface Preferences {
  profile: Profile;
  workspace: WorkspaceInfo;
  timeFormat: "12h" | "24h";
  weekStart: "sunday" | "monday";
  homeLayout: HomeLayout;
}

/** Home personalization — section order/visibility and defaults (this device). */
export interface HomeLayout {
  /** Section ids in display order; hidden sections keep their position. */
  order: HomeSectionId[];
  hidden: HomeSectionId[];
  /** Which priority tab Home opens with. */
  defaultPriorityFilter: PriorityFilter;
  /** Open Home directly into focus on the chosen priority. */
  defaultView: "overview" | "focus";
}

export type HomeSectionId = "briefing" | "next-meeting" | "my-day" | "priorities" | "attention";
export type PriorityFilter = "overdue" | "today" | "upcoming" | "waiting" | "completed";

export const HOME_SECTIONS: { id: HomeSectionId; label: string }[] = [
  { id: "briefing", label: "Daily briefing" },
  { id: "next-meeting", label: "Next meeting" },
  { id: "my-day", label: "My day timeline" },
  { id: "priorities", label: "My priorities" },
  { id: "attention", label: "Needs attention" },
];

export const defaultHomeLayout: HomeLayout = {
  order: ["briefing", "next-meeting", "my-day", "priorities", "attention"],
  hidden: [],
  defaultPriorityFilter: "today",
  defaultView: "overview",
};

export const defaultPreferences: Preferences = {
  profile: { name: "", email: "", role: "", timezone: "" },
  workspace: { name: "Personal Workspace", kind: "personal", type: "" },
  timeFormat: "12h",
  weekStart: "monday",
  homeLayout: defaultHomeLayout,
};

const STORAGE_KEY = "meetingos:preferences:v1";

interface PreferencesContextValue {
  preferences: Preferences;
  /** True once stored preferences have been read from localStorage. */
  hydrated: boolean;
  update: (patch: Partial<Preferences>) => void;
  updateProfile: (patch: Partial<Profile>) => void;
  updateWorkspace: (patch: Partial<WorkspaceInfo>) => void;
  updateHomeLayout: (patch: Partial<HomeLayout>) => void;
}

const PreferencesContext = React.createContext<PreferencesContextValue | null>(null);

export function PreferencesProvider({ children }: { children: React.ReactNode }) {
  const [preferences, setPreferences] = React.useState<Preferences>(defaultPreferences);
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Preferences>;
        // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate stored preferences after mount (SSR-safe)
        setPreferences({
          ...defaultPreferences,
          ...parsed,
          profile: { ...defaultPreferences.profile, ...parsed.profile },
          workspace: { ...defaultPreferences.workspace, ...parsed.workspace },
          homeLayout: { ...defaultHomeLayout, ...parsed.homeLayout },
        });
      }
    } catch {
      // Corrupted or unavailable storage — fall back to defaults.
    }
    setHydrated(true);
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // Storage unavailable (private mode, quota) — preferences stay in memory.
    }
  }, [preferences, hydrated]);

  const update = React.useCallback((patch: Partial<Preferences>) => {
    setPreferences((current) => ({ ...current, ...patch }));
  }, []);

  const updateHomeLayout = React.useCallback((patch: Partial<HomeLayout>) => {
    setPreferences((current) => ({ ...current, homeLayout: { ...current.homeLayout, ...patch } }));
  }, []);

  const updateProfile = React.useCallback((patch: Partial<Profile>) => {
    setPreferences((current) => ({
      ...current,
      profile: { ...current.profile, ...patch },
    }));
  }, []);

  const updateWorkspace = React.useCallback((patch: Partial<WorkspaceInfo>) => {
    setPreferences((current) => ({
      ...current,
      workspace: { ...current.workspace, ...patch },
    }));
  }, []);

  const value = React.useMemo(
    () => ({ preferences, hydrated, update, updateProfile, updateWorkspace, updateHomeLayout }),
    [preferences, hydrated, update, updateProfile, updateWorkspace, updateHomeLayout],
  );

  return <PreferencesContext.Provider value={value}>{children}</PreferencesContext.Provider>;
}

export function usePreferences(): PreferencesContextValue {
  const context = React.useContext(PreferencesContext);
  if (!context) throw new Error("usePreferences must be used within <PreferencesProvider>");
  return context;
}
