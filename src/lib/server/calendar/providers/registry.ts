import { devMailboxEnabled } from "@/lib/inbox/providers/registry";
import { OAUTH, oauthConfigured, type CalendarOAuthId } from "@/lib/server/inbox/providers/oauth";
import { devCalendarAdapter } from "./dev";
import { googleCalendarAdapter } from "./google";
import { outlookCalendarAdapter } from "./outlook";
import type { CalendarAdapter } from "./types";

const adapters: Record<string, CalendarAdapter> = {
  dev: devCalendarAdapter,
  google: googleCalendarAdapter,
  outlook: outlookCalendarAdapter,
};

export function getCalendarAdapter(provider: string): CalendarAdapter {
  const adapter = adapters[provider];
  if (!adapter) throw new Error(`Unknown calendar provider: ${provider}`);
  return adapter;
}

export function calendarOAuthId(provider: string): CalendarOAuthId | null {
  return provider === "google" ? "google-calendar" : provider === "outlook" ? "outlook-calendar" : null;
}

export interface CalendarProviderOption {
  id: "google" | "outlook" | "dev";
  label: string;
  available: boolean;
}

/** What the connect screen may offer right now. */
export function calendarProviderOptions(): CalendarProviderOption[] {
  return [
    { id: "google", label: OAUTH["google-calendar"].label, available: oauthConfigured("google-calendar") },
    { id: "outlook", label: OAUTH["outlook-calendar"].label, available: oauthConfigured("outlook-calendar") },
    ...(devMailboxEnabled() ? [{ id: "dev" as const, label: "Sample calendar", available: true }] : []),
  ];
}
