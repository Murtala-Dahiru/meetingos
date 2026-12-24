"use client";

import * as React from "react";
import { useChat } from "@/components/communicate/chat-provider";
import type { PersonCard, PersonContext } from "@/lib/people/identity";
import { send } from "./shared";

/**
 * Profile cards already read, so opening one twice, or after pointing at it,
 * is immediate. Kept for a minute, per signed-in account, in memory only.
 */

export type CardEntry = { card: PersonCard } | { missing: true } | { error: string };
interface Slot {
  at: number;
  entry: CardEntry | null;
  loading: boolean;
}

const FRESH_MS = 60_000;
const LIMIT = 300;
const slots = new Map<string, Slot>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

function load(key: string, ref: string, name: string): void {
  const slot = slots.get(key);
  if (slot && (slot.loading || (slot.entry && !("error" in slot.entry) && Date.now() - slot.at < FRESH_MS))) return;
  if (slots.size > LIMIT) slots.delete(slots.keys().next().value!);
  slots.set(key, { at: Date.now(), entry: slot?.entry && !("error" in slot.entry) ? slot.entry : null, loading: true });
  emit();
  void send<{ data: PersonCard }>(`/api/people/card?ref=${encodeURIComponent(ref)}&name=${encodeURIComponent(name)}`).then((result) => {
    slots.set(key, { at: Date.now(), loading: false, entry: result.ok ? { card: result.data } : result.code === "not-found" ? { missing: true } : { error: result.message } });
    emit();
  });
}

/** After a change to anybody: every open card reads itself again. */
export function refreshPeople(): void {
  slots.forEach((slot) => (slot.at = 0));
  emit();
}

/** The card for `person`. Read when `wanted`; `prefetch` reads it ahead. */
export function usePersonCard(person: string, name: string, wanted: boolean) {
  const me = useChat((chat) => chat.me);
  const key = `${me}|${person}|${name}`;
  const slot = React.useSyncExternalStore(subscribe, () => slots.get(key), () => undefined);
  const stale = !slot || (!slot.loading && slot.at === 0);
  React.useEffect(() => {
    if (wanted && stale) load(key, person, name);
  }, [wanted, stale, key, person, name]);
  const prefetch = React.useCallback(() => load(key, person, name), [key, person, name]);
  return { entry: slot?.entry ?? null, prefetch };
}

/** Last contact, next meeting and open promises. Read after the card, so the card never waits for it. */
export function usePersonContext(ref: string | null): PersonContext | null {
  const [state, setState] = React.useState<{ ref: string; data: PersonContext } | null>(null);
  React.useEffect(() => {
    if (!ref) return;
    const controller = new AbortController();
    void send<{ data: PersonContext }>(`/api/people/card?context=1&ref=${encodeURIComponent(ref)}`, { signal: controller.signal }).then((result) => {
      if (result.ok && !controller.signal.aborted) setState({ ref, data: result.data });
    });
    return () => controller.abort();
  }, [ref]);
  return state && state.ref === ref ? state.data : null;
}
