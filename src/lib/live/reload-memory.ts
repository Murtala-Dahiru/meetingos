/**
 * A reload is not a goodbye. What this tab was doing in a call or a meeting
 * is written down as the page goes, and read once by the page that comes
 * next. sessionStorage belongs to one tab, so another tab never takes over.
 */

/** Longer than this and the server has given the seat up. */
const KEEP_MS = 25_000;

export function keepForReload(key: string, memory: { me: string }, now = Date.now()): void {
  try {
    sessionStorage.setItem(key, JSON.stringify({ ...memory, at: now }));
  } catch {
    // Then a reload ends it, as closing the tab would.
  }
}

/** `me` is whose it was: somebody else may have signed in to the same tab. */
export function takeAfterReload<T extends { me: string }>(key: string, me: string, now = Date.now()): (T & { at: number }) | null {
  try {
    const raw = sessionStorage.getItem(key);
    sessionStorage.removeItem(key);
    const memory = raw ? (JSON.parse(raw) as T & { at: number }) : null;
    return memory && memory.me === me && now - memory.at < KEEP_MS ? memory : null;
  } catch {
    return null;
  }
}
