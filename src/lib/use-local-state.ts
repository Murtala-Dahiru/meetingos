"use client";

import * as React from "react";

/**
 * Small hook for state persisted to localStorage (sidebar collapse,
 * notification preferences, and similar Phase-1 local settings). Falls back
 * gracefully when storage is unavailable.
 */
export function useLocalState<T>(key: string, initialValue: T) {
  const [value, setValue] = React.useState<T>(initialValue);
  const [hydrated, setHydrated] = React.useState(false);

  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw !== null) {
        // eslint-disable-next-line react-hooks/set-state-in-effect -- hydrate stored value after mount (SSR-safe)
        setValue(JSON.parse(raw) as T);
      }
    } catch {
      // Unreadable or missing — keep the initial value.
    }
    setHydrated(true);
  }, [key]);

  React.useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Storage unavailable — keep state in memory.
    }
  }, [key, value, hydrated]);

  return [value, setValue] as const;
}
