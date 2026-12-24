"use client";

import * as React from "react";
import { DEFAULT_DISPLAY, readDisplay, type DisplayPrefs } from "@/lib/settings/model";
import { saveToAccount } from "@/lib/settings/sync";
import { DISPLAY_STORAGE_KEY, THEME_STORAGE_KEY } from "@/lib/theme-key";

export { DISPLAY_STORAGE_KEY, THEME_STORAGE_KEY };

/**
 * How MeetingOS looks. Kept with the account, and copied to this browser so
 * the root layout script can apply it before anything is painted. "system"
 * follows the computer.
 */
export type ThemePreference = DisplayPrefs["theme"];

const systemPrefersDark = () => typeof window !== "undefined" && window.matchMedia("(prefers-color-scheme: dark)").matches;

/** The same as DISPLAY_SCRIPT in lib/display-script.ts does before the first paint. */
function apply(display: DisplayPrefs) {
  const root = document.documentElement;
  // Switch instantly: no component should animate its colours during a theme change.
  const style = document.createElement("style");
  style.textContent = "*,*::before,*::after{transition:none!important}";
  document.head.appendChild(style);
  root.classList.toggle("dark", display.theme === "dark" || (display.theme === "system" && systemPrefersDark()));
  root.dataset.contrast = display.contrast;
  root.dataset.textSize = display.textSize;
  root.dataset.motion = display.motion;
  void window.getComputedStyle(root).opacity;
  requestAnimationFrame(() => style.remove());
}

let current: DisplayPrefs | null = null;
export function readStoredDisplay(): DisplayPrefs {
  if (current) return current;
  try {
    current = readDisplay({ ...(JSON.parse(window.localStorage.getItem(DISPLAY_STORAGE_KEY) ?? "{}") as object), theme: window.localStorage.getItem(THEME_STORAGE_KEY) });
  } catch {
    current = DEFAULT_DISPLAY;
  }
  return current;
}

const listeners = new Set<() => void>();
function store(next: DisplayPrefs) {
  current = next;
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next.theme);
    window.localStorage.setItem(DISPLAY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Storage unavailable: still applied to this page.
  }
  apply(next);
  for (const listener of [...listeners]) listener();
}

/** Takes over what the account says. */
export function adoptDisplay(from: DisplayPrefs): void {
  const next = readDisplay(from);
  const now = readStoredDisplay();
  if ((Object.keys(next) as (keyof DisplayPrefs)[]).some((key) => next[key] !== now[key])) store(next);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const media = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystemChange = () => {
    if (readStoredDisplay().theme === "system") apply(readStoredDisplay());
    listener();
  };
  // Another tab changed it.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== THEME_STORAGE_KEY && event.key !== DISPLAY_STORAGE_KEY) return;
    current = null;
    apply(readStoredDisplay());
    listener();
  };
  media.addEventListener("change", onSystemChange);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    media.removeEventListener("change", onSystemChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useDisplay(): [DisplayPrefs, (change: Partial<DisplayPrefs>) => void] {
  const display = React.useSyncExternalStore(subscribe, readStoredDisplay, () => DEFAULT_DISPLAY);
  const change = React.useCallback((next: Partial<DisplayPrefs>) => {
    store({ ...readStoredDisplay(), ...next });
    saveToAccount(next);
  }, []);
  return [display, change];
}

/** Read and change the theme. */
export function useTheme() {
  const [{ theme }, change] = useDisplay();
  const setTheme = React.useCallback((next: ThemePreference) => change({ theme: next }), [change]);
  const resolved: "light" | "dark" = theme === "dark" || (theme === "system" && systemPrefersDark()) ? "dark" : "light";
  return { theme, resolved, setTheme };
}
