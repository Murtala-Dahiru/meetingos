"use client";

import * as React from "react";
import { onSignOut } from "@/lib/communicate/before-sign-out";

/** People opened from search lately, on this device. Kept per account and cleared when signing out. */
export interface RecentPerson {
  ref: string;
  name: string;
  detail: string;
}

const keyOf = (me: string) => `meetingos:recent-people:${me}`;

export function useRecentPeople(me: string) {
  const [recent, setRecent] = React.useState<RecentPerson[]>([]);
  const read = React.useCallback(() => {
    try {
      setRecent((JSON.parse(window.localStorage.getItem(keyOf(me)) ?? "[]") as RecentPerson[]).slice(0, 5));
    } catch {
      setRecent([]);
    }
  }, [me]);
  React.useEffect(() => onSignOut(() => window.localStorage.removeItem(keyOf(me))), [me]);
  const remember = (person: RecentPerson) => {
    const next = [person, ...recent.filter((item) => item.ref !== person.ref)].slice(0, 5);
    setRecent(next);
    try {
      window.localStorage.setItem(keyOf(me), JSON.stringify(next));
    } catch {
      // Storage unavailable: remembered until the page closes.
    }
  };
  return { recent, read, remember };
}
