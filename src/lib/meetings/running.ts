"use client";

import * as React from "react";

/**
 * The meeting this window is in, for whoever has to know without being part
 * of it: calls don't ring on top of a meeting, and a new call or meeting
 * leaves the old one first.
 */
export interface RunningMeeting {
  meetingId: string;
  title: string;
  recording: boolean;
  leave: () => void;
}

let running: RunningMeeting | null = null;
const listeners = new Set<() => void>();

export function setRunningMeeting(next: RunningMeeting | null): void {
  running = next;
  for (const listener of listeners) listener();
}
export const runningMeeting = (): RunningMeeting | null => running;

/** Resolves once the meeting is left, which takes a moment. False if it is still there after that. */
export function meetingIsOver(patienceMs = 4000): Promise<boolean> {
  if (!running) return Promise.resolve(true);
  return new Promise((resolve) => {
    const finish = (over: boolean) => {
      clearTimeout(timer);
      listeners.delete(look);
      resolve(over);
    };
    const look = () => running === null && finish(true);
    const timer = setTimeout(() => finish(running === null), patienceMs);
    listeners.add(look);
  });
}

export function useRunningMeeting(): RunningMeeting | null {
  return React.useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    runningMeeting,
    () => null,
  );
}
