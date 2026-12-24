import type { CalendarEventView } from "@/lib/calendar/model";

/**
 * Lookups over GET. Server actions run one after another, so a slow save
 * would hold up typing in a search box or opening an event.
 */
async function read<T>(path: string, signal?: AbortSignal): Promise<T | null> {
  const response = await fetch(`/api/calendar/${path}`, { signal, cache: "no-store" });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return (await response.json()) as T;
}

/** Null when the event is gone or was never visible to this user. */
export async function fetchEvent(eventId: string, occurrenceStartUtc?: string | null): Promise<CalendarEventView | null> {
  const at = occurrenceStartUtc ? `?at=${encodeURIComponent(occurrenceStartUtc)}` : "";
  return (await read<{ event: CalendarEventView }>(`events/${encodeURIComponent(eventId)}${at}`))?.event ?? null;
}

export async function fetchMatchingEvents(query: string, signal?: AbortSignal): Promise<CalendarEventView[]> {
  return (await read<{ events: CalendarEventView[] }>(`search?q=${encodeURIComponent(query)}`, signal))?.events ?? [];
}

export async function fetchPeople(query: string, signal?: AbortSignal): Promise<{ emailAddress: string; name: string }[]> {
  return (await read<{ people: { emailAddress: string; name: string }[] }>(`people?q=${encodeURIComponent(query)}`, signal))?.people ?? [];
}
