/**
 * Calendar provider registry — mirrors the Phase 2 inbox registry.
 */

import type { CalendarAdapter } from "./types";
import { devCalendarAdapter } from "./dev";
import { googleCalendarAdapter } from "./google";
import { outlookCalendarAdapter } from "./outlook";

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

export function listCalendarProviders(): CalendarAdapter[] {
  return Object.values(adapters);
}
