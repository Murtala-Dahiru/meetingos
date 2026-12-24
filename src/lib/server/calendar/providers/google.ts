import { createHash } from "node:crypto";
import { dayKeyInZone, dayKeyMinuteToUtc, allDayRange, isTimeZone } from "@/lib/calendar/tz";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { providerFetch, providerJson } from "@/lib/server/inbox/providers/http";
import { parseRrule, toRrule } from "@/lib/server/calendar/ics";
import type { AdapterContext, CalendarAdapter, ExternalEvent, ExternalEventDraft, WrittenEvent } from "./types";

const API = "https://www.googleapis.com/calendar/v3";
const eventsUrl = (calendarId: string, path = "") => `${API}/calendars/${encodeURIComponent(calendarId)}/events${path}`;
const eventUrl = (calendarId: string, id: string) => eventsUrl(calendarId, `/${encodeURIComponent(id)}`);

interface GoogleTime {
  dateTime?: string;
  date?: string;
  timeZone?: string;
}
interface GoogleEvent {
  id: string;
  etag?: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  hangoutLink?: string;
  start?: GoogleTime;
  end?: GoogleTime;
  transparency?: string;
  visibility?: string;
  recurrence?: string[];
  recurringEventId?: string;
  originalStartTime?: GoogleTime;
  organizer?: { email?: string; displayName?: string };
  attendees?: { email?: string; displayName?: string; responseStatus?: string; optional?: boolean; organizer?: boolean; resource?: boolean }[];
}
interface EventPage {
  items?: GoogleEvent[];
  nextPageToken?: string;
  nextSyncToken?: string;
  timeZone?: string;
}

const RSVP = { accepted: "accepted", declined: "declined", tentative: "tentative", needsAction: "pending" } as const;

function instant(time: GoogleTime, zone: string): Date {
  return time.dateTime ? new Date(time.dateTime) : dayKeyMinuteToUtc(time.date!, 0, zone);
}

/** Google descriptions may contain simple HTML; the app stores plain text. */
function plain(value: string): string {
  if (!/<[a-z/]/i.test(value)) return value;
  return value
    .replace(/<br\s*\/?>|<\/(p|div|li)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .trim();
}

export function fromGoogle(item: GoogleEvent, calendarZone: string): ExternalEvent | null {
  if (!item.start || !item.end || item.status === "cancelled") return null;
  const isAllDay = Boolean(item.start.date);
  const named = item.start.timeZone;
  const zone = !isAllDay && named && isTimeZone(named) ? named : calendarZone;
  const participants: ExternalEvent["participants"] = [];
  for (const attendee of item.attendees ?? []) {
    if (!attendee.email || attendee.resource) continue;
    participants.push({
      emailAddress: attendee.email.toLowerCase(),
      name: attendee.displayName || attendee.email,
      role: attendee.organizer ? "organizer" : attendee.optional ? "optional" : "required",
      rsvp: RSVP[attendee.responseStatus as keyof typeof RSVP] ?? "unknown",
    });
  }
  const organizer = item.organizer?.email?.toLowerCase();
  if (participants.length > 0 && organizer && !participants.some((person) => person.role === "organizer")) {
    participants.push({ emailAddress: organizer, name: item.organizer?.displayName || organizer, role: "organizer", rsvp: "accepted" });
  }
  const rules = item.recurrence ?? [];
  return {
    providerEventId: item.id,
    etag: item.etag ?? null,
    title: item.summary?.trim() || "(No title)",
    description: plain(item.description ?? ""),
    location: item.location ?? "",
    videoUrl: item.hangoutLink ?? null,
    startUtc: instant(item.start, zone),
    endUtc: instant(item.end, zone),
    isAllDay,
    timeZone: zone,
    status: item.status === "tentative" ? "tentative" : "confirmed",
    showAsBusy: item.transparency !== "transparent",
    isPrivate: item.visibility === "private" || item.visibility === "confidential",
    participants,
    seriesId: item.recurringEventId ?? null,
    originalStartUtc: item.originalStartTime ? instant(item.originalStartTime, zone) : null,
    recurrence: rules.length === 0 ? null : rules.length === 1 ? (parseRrule(rules[0]!, zone) ?? undefined) : undefined,
  };
}

function toGoogle(draft: ExternalEventDraft) {
  const days = draft.isAllDay ? allDayRange(draft.startUtc, draft.endUtc, draft.timeZone) : null;
  return {
    summary: draft.title,
    description: draft.description,
    location: draft.location,
    start: days ? { date: days.startKey, dateTime: null } : { dateTime: draft.startUtc.toISOString(), timeZone: draft.timeZone, date: null },
    end: days ? { date: days.endKey, dateTime: null } : { dateTime: draft.endUtc.toISOString(), timeZone: draft.timeZone, date: null },
    status: draft.status,
    transparency: draft.showAsBusy ? "opaque" : "transparent",
    visibility: draft.isPrivate ? "private" : "default",
    attendees: draft.participants.map((person) => ({
      email: person.emailAddress,
      displayName: person.name,
      optional: person.optional,
      // Google replaces the whole list: without this, every answer is lost.
      responseStatus: person.rsvp === "pending" || person.rsvp === "unknown" ? "needsAction" : person.rsvp,
    })),
    ...(draft.recurrence === undefined
      ? {}
      : { recurrence: draft.recurrence ? [`RRULE:${toRrule(draft.recurrence, draft)}`] : [] }),
  };
}

const written = (event: GoogleEvent): WrittenEvent => ({
  providerEventId: event.id,
  etag: event.etag ?? null,
  videoUrl: event.hangoutLink ?? null,
});

const query = (values: Record<string, string | undefined>) =>
  new URLSearchParams(Object.entries(values).filter((entry): entry is [string, string] => entry[1] !== undefined)).toString();

async function pages(ctx: AdapterContext, url: string, params: Record<string, string>) {
  const items: GoogleEvent[] = [];
  let [pageToken, syncToken, zone]: (string | undefined)[] = [];
  do {
    const page: EventPage = await providerJson<EventPage>(ctx, `${url}?${query({ ...params, pageToken })}`);
    items.push(...(page.items ?? []));
    zone = page.timeZone ?? zone;
    pageToken = page.nextPageToken;
    syncToken = page.nextSyncToken;
  } while (pageToken);
  return { items, syncToken: syncToken ?? null, zone: zone && isTimeZone(zone) ? zone : "UTC" };
}

export const googleCalendarAdapter: CalendarAdapter = {
  id: "google",
  invites: "on-request",

  async listCalendars(ctx) {
    interface Entry {
      id: string;
      summary?: string;
      summaryOverride?: string;
      primary?: boolean;
      accessRole?: string;
      timeZone?: string;
      deleted?: boolean;
    }
    const entries: Entry[] = [];
    let pageToken: string | undefined;
    do {
      const page = await providerJson<{ items?: Entry[]; nextPageToken?: string }>(
        ctx,
        `${API}/users/me/calendarList?${query({ maxResults: "250", minAccessRole: "reader", pageToken })}`,
      );
      entries.push(...(page.items ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken);
    return entries
      .filter((entry) => !entry.deleted)
      .map((entry) => ({
        externalCalendarId: entry.id,
        displayName: entry.summaryOverride || entry.summary || entry.id,
        isPrimary: Boolean(entry.primary),
        isWritable: entry.accessRole === "owner" || entry.accessRole === "writer",
        timeZone: entry.timeZone ?? null,
      }));
  },

  async pull(ctx, calendarId, cursor, window) {
    // A sync token can't be combined with a time range: the range is fixed by
    // the full pull that produced the token.
    const { items, syncToken, zone } = await pages(ctx, eventsUrl(calendarId), {
      singleEvents: "true",
      maxResults: "500",
      ...(cursor
        ? { syncToken: cursor }
        : { timeMin: window.start.toISOString(), timeMax: window.end.toISOString(), showDeleted: "false" }),
    });
    return {
      changed: items.flatMap((item) => fromGoogle(item, zone) ?? []),
      // Deleted items often carry nothing but an id.
      deletedIds: items.filter((item) => item.status === "cancelled").map((item) => item.id),
      nextCursor: syncToken,
      full: !cursor,
    };
  },

  async getEvent(ctx, calendarId, eventId) {
    try {
      const item = await providerJson<GoogleEvent>(ctx, eventUrl(calendarId, eventId));
      return fromGoogle(item, item.start?.timeZone ?? "UTC");
    } catch (error) {
      if (error instanceof ProviderError && (error.code === "not-found" || error.code === "cursor-expired")) return null;
      throw error;
    }
  },

  async listInstances(ctx, calendarId, seriesId, window) {
    const { items, zone } = await pages(ctx, `${eventUrl(calendarId, seriesId)}/instances`, {
      timeMin: window.start.toISOString(),
      timeMax: window.end.toISOString(),
      maxResults: "500",
    });
    return items.flatMap((item) => fromGoogle(item, zone) ?? []);
  },

  async createEvent(ctx, calendarId, draft, key) {
    // The id is derived from our own, so a repeated create meets itself.
    const id = createHash("sha256").update(key).digest("hex").slice(0, 40);
    const params = query({ sendUpdates: draft.notify ? "all" : "none", conferenceDataVersion: draft.createVideo ? "1" : undefined });
    try {
      return written(
        await providerJson<GoogleEvent>(ctx, `${eventsUrl(calendarId)}?${params}`, {
          method: "POST",
          json: {
            ...toGoogle(draft),
            id,
            ...(draft.createVideo
              ? { conferenceData: { createRequest: { requestId: id, conferenceSolutionKey: { type: "hangoutsMeet" } } } }
              : {}),
          },
        }),
      );
    } catch (error) {
      if (!(error instanceof ProviderError && error.code === "conflict")) throw error;
      const existing = await providerJson<GoogleEvent>(ctx, eventUrl(calendarId, id));
      if (existing.status === "cancelled") throw error;
      return written(existing);
    }
  },

  async updateEvent(ctx, calendarId, eventId, draft, etag) {
    const params = query({ sendUpdates: draft.notify ? "all" : "none", conferenceDataVersion: draft.createVideo ? "1" : undefined });
    const body = toGoogle(draft);
    return written(
      await providerJson<GoogleEvent>(ctx, `${eventUrl(calendarId, eventId)}?${params}`, {
        method: "PATCH",
        headers: etag ? { "If-Match": etag } : undefined,
        json: {
          ...body,
          ...(draft.createVideo
            ? {
                conferenceData: {
                  createRequest: {
                    requestId: createHash("sha256").update(eventId).digest("hex").slice(0, 40),
                    conferenceSolutionKey: { type: "hangoutsMeet" },
                  },
                },
              }
            : {}),
        },
      }),
    );
  },

  async deleteEvent(ctx, calendarId, eventId, { notify }) {
    try {
      await providerFetch(ctx, `${eventUrl(calendarId, eventId)}?${query({ sendUpdates: notify ? "all" : "none" })}`, {
        method: "DELETE",
      });
    } catch (error) {
      // 404 and 410: already gone, which is what was asked for.
      if (!(error instanceof ProviderError && (error.code === "not-found" || error.code === "cursor-expired"))) throw error;
    }
  },

  async findInstance(_ctx, _calendarId, seriesId, original) {
    const suffix = original.isAllDay
      ? dayKeyInZone(original.startUtc, original.timeZone).replace(/-/g, "")
      : original.startUtc.toISOString().replace(/[-:]|\.\d{3}/g, "");
    return `${seriesId}_${suffix}`;
  },

  async watch(ctx, calendarId, channel) {
    const result = await providerJson<{ resourceId: string; expiration?: string }>(ctx, eventsUrl(calendarId, "/watch"), {
      method: "POST",
      json: { id: channel.id, type: "web_hook", address: channel.url, token: channel.secret },
    });
    return {
      watchId: channel.id,
      resourceId: result.resourceId,
      expiresAt: new Date(Number(result.expiration ?? Date.now() + 86_400_000)),
    };
  },

  async unwatch(ctx, watch) {
    await providerFetch(ctx, `${API}/channels/stop`, { method: "POST", json: { id: watch.watchId, resourceId: watch.resourceId } });
  },
};
