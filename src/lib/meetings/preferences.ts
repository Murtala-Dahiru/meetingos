"use client";

import * as React from "react";
import { DEFAULT_MEETING, readMeeting, type MeetingPrefs } from "@/lib/settings/model";
import { saveToAccount } from "@/lib/settings/sync";

/**
 * How somebody likes to see, join and make meetings. Kept with the account;
 * this browser has a copy, which is all a guest has.
 */
export type MeetingPreferences = MeetingPrefs;

const KEY = "meetingos.meeting.preferences";
const listeners = new Set<() => void>();
let current: MeetingPreferences | null = null;

export function readPreferences(): MeetingPreferences {
  if (current) return current;
  if (typeof window === "undefined") return DEFAULT_MEETING;
  try {
    current = readMeeting(localStorage.getItem(KEY));
  } catch {
    current = DEFAULT_MEETING;
  }
  return current;
}

function store(next: MeetingPreferences) {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Only for this time, then.
  }
  for (const listener of [...listeners]) listener();
}

/** Takes over what the account says; with null it only answers what this browser has. */
export function adoptMeetingPreferences(from: MeetingPreferences | null): MeetingPreferences {
  if (from) store(readMeeting(from));
  return readPreferences();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function change(next: Partial<MeetingPreferences>): void {
  store({ ...readPreferences(), ...next });
  saveToAccount({ meeting: next });
}

export const usePreferences = (): [MeetingPreferences, (change: Partial<MeetingPreferences>) => void] => [React.useSyncExternalStore(subscribe, readPreferences, () => DEFAULT_MEETING), change];
