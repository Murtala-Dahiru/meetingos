"use client";

import * as React from "react";
import { DEFAULT_CHAT, readChat, type ChatWritingPrefs } from "@/lib/settings/model";
import { saveToAccount } from "@/lib/settings/sync";

/** How this person likes to write and to see the list. Kept with the account, with a copy in this browser. */
export type ChatPrefs = ChatWritingPrefs;

const KEY = "meetingos.chat.prefs";
const listeners = new Set<() => void>();
let current: ChatPrefs | null = null;

function read(): ChatPrefs {
  if (current) return current;
  try {
    current = readChat(localStorage.getItem(KEY));
  } catch {
    current = DEFAULT_CHAT;
  }
  return current;
}
function store(next: ChatPrefs): void {
  current = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Until the page is closed, then.
  }
  for (const listener of [...listeners]) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const other = (event: StorageEvent) => {
    if (event.key !== KEY) return;
    current = null;
    listener();
  };
  window.addEventListener("storage", other);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", other);
  };
}

/** Takes over what the account says; with null it only answers what this browser has. */
export function adoptChatPrefs(from: ChatPrefs | null): ChatPrefs {
  if (from) store(readChat(from));
  return read();
}
export function changeChatPrefs(change: Partial<ChatPrefs>): void {
  store({ ...read(), ...change });
  saveToAccount({ chat: change });
}
export const useChatPrefs = (): ChatPrefs => React.useSyncExternalStore(subscribe, read, () => DEFAULT_CHAT);
