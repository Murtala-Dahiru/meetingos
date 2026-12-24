"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** Filters live in the address, so a filtered list can be shared, reloaded and gone back to. */
export function useFilters() {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = React.useTransition();
  const set = React.useCallback(
    (changes: Record<string, string | null>) => {
      const next = new URLSearchParams(params);
      // A changed filter starts again at the first page.
      if (!("page" in changes)) next.delete("page");
      for (const [key, value] of Object.entries(changes)) {
        if (value) next.set(key, value);
        else next.delete(key);
      }
      startTransition(() => router.replace(`${pathname}?${next}`, { scroll: "page" in changes }));
    },
    [params, pathname, router],
  );
  return { params, pending, set };
}

/** Text that reaches the address a moment after typing stops. */
export function useSearchText(set: (changes: Record<string, string | null>) => void, applied: string) {
  const [text, setText] = React.useState(applied);
  const latest = React.useRef(set);
  React.useEffect(() => {
    latest.current = set;
  }, [set]);
  React.useEffect(() => {
    if (text.trim() === applied) return;
    const timer = window.setTimeout(() => latest.current({ q: text.trim() || null }), 300);
    return () => window.clearTimeout(timer);
  }, [text, applied]);
  return [text, setText] as const;
}
