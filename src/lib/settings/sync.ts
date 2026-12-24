import type { AccountPrefsPatch } from "@/lib/settings/model";

/**
 * Sends changed preferences to the account. Changes made shortly after each
 * other travel together. Guests have no account: theirs stay in the browser.
 */

export type SaveState = "idle" | "saving" | "saved" | "failed";
interface Snapshot {
  state: SaveState;
  message: string | null;
  /** The change is kept here and can be sent again. Otherwise it was taken back. */
  again: boolean;
}

let signedIn = false;
let waiting: AccountPrefsPatch | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let sending: Promise<void> | null = null;
/** What waits is a hand-over nobody asked for, so nothing is said about it. */
let quiet = false;
let snapshot: Snapshot = { state: "idle", message: null, again: false };
const listeners = new Set<() => void>();

const show = (state: SaveState, message: string | null = null, again = false) => {
  snapshot = { state, message, again };
  for (const listener of [...listeners]) listener();
};

type Group = "homeLayout" | "meeting" | "chat" | "notifications";
const GROUPS: Group[] = ["homeLayout", "meeting", "chat", "notifications"];
/** The later change wins, one field at a time. */
export function mergePatches(first: AccountPrefsPatch, then: AccountPrefsPatch): AccountPrefsPatch {
  const out: Record<string, unknown> = { ...first, ...then };
  for (const group of GROUPS) {
    if (!first[group] || !then[group]) continue;
    const merged: Record<string, unknown> = { ...first[group], ...then[group] };
    if (group === "notifications") for (const [id, one] of Object.entries(then.notifications!)) merged[id] = { ...(first.notifications as Record<string, object>)[id], ...one };
    out[group] = merged;
  }
  return out as AccountPrefsPatch;
}

async function flush(): Promise<void> {
  clearTimeout(timer);
  if (sending) return sending;
  if (!waiting) return;
  const change = waiting;
  const silent = quiet;
  waiting = null;
  quiet = false;
  if (!silent) show("saving");
  sending = (async () => {
    let message: string | null = "Check your connection and try again.";
    try {
      const response = await fetch("/api/settings/preferences", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change), keepalive: true });
      const body = (await response.json().catch(() => null)) as { ok?: boolean; message?: string } | null;
      message = response.ok && body?.ok ? null : (body?.message ?? message);
    } catch {
      // Said below.
    }
    sending = null;
    if (message === null) {
      if (waiting) return flush();
      return silent ? undefined : show("saved");
    }
    // Kept for the next try, under whatever was changed since.
    const later = waiting !== null;
    waiting = waiting ? mergePatches(change, waiting) : change;
    // A failed hand-over goes along with the next change, or is made again at the next visit.
    if (silent && !later) quiet = true;
    else show("failed", message, true);
  })();
  return sending;
}

export function saveToAccount(change: AccountPrefsPatch, wait = 400, unasked = false): void {
  if (!signedIn) return;
  quiet = unasked && (waiting === null || quiet);
  waiting = waiting ? mergePatches(waiting, change) : change;
  if (!quiet) show("saving");
  clearTimeout(timer);
  timer = setTimeout(() => void flush(), wait);
}
export const retrySave = () => void flush();
export const setSignedIn = (value: boolean) => {
  signedIn = value;
};

export const subscribeSave = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const saveSnapshot = () => snapshot;
/** Settings with an address of their own say here how saving goes. */
export const reportSave = (state: SaveState, message: string | null = null) => show(state, message);

if (typeof window !== "undefined") window.addEventListener("pagehide", () => void (waiting && snapshot.state !== "failed" && flush()));
