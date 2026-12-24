import { allDayRange, dayKeyInZone, localParts } from "@/lib/calendar/tz";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { providerFetch, providerJson } from "@/lib/server/inbox/providers/http";
import type { RecurrenceSpec } from "@/lib/server/calendar/recurrence";
import type { AdapterContext, CalendarAdapter, ExternalEvent, ExternalEventDraft, WrittenEvent } from "./types";

const GRAPH = "https://graph.microsoft.com/v1.0";
const SUBSCRIPTION_MS = 6 * 86_400_000;
// Times come back in UTC, so no Windows zone names need translating.
const READ = { Prefer: 'outlook.timezone="UTC", outlook.body-content-type="text", odata.maxpagesize=100' };

const calendarUrl = (calendarId: string, path: string) => `${GRAPH}/me/calendars/${encodeURIComponent(calendarId)}${path}`;
const eventUrl = (calendarId: string, id: string) => calendarUrl(calendarId, `/events/${encodeURIComponent(id)}`);

interface GraphTime {
  dateTime: string;
  timeZone?: string;
}
interface GraphRecurrence {
  pattern: { type: string; interval: number; daysOfWeek?: string[]; dayOfMonth?: number; month?: number; firstDayOfWeek?: string };
  range: { type: string; startDate?: string; endDate?: string; numberOfOccurrences?: number; recurrenceTimeZone?: string };
}
interface GraphEvent {
  id: string;
  "@odata.etag"?: string;
  "@removed"?: { reason: string };
  type?: "singleInstance" | "occurrence" | "exception" | "seriesMaster";
  seriesMasterId?: string | null;
  originalStart?: string | null;
  subject?: string;
  body?: { content?: string };
  location?: { displayName?: string };
  start?: GraphTime;
  end?: GraphTime;
  isAllDay?: boolean;
  isCancelled?: boolean;
  showAs?: string;
  sensitivity?: string;
  onlineMeeting?: { joinUrl?: string } | null;
  recurrence?: GraphRecurrence | null;
  organizer?: { emailAddress?: { address?: string; name?: string } };
  attendees?: { type?: string; emailAddress?: { address?: string; name?: string }; status?: { response?: string } }[];
}

const RSVP = {
  accepted: "accepted",
  organizer: "accepted",
  declined: "declined",
  tentativelyAccepted: "tentative",
  notResponded: "pending",
  none: "pending",
} as const;
const DAYS = { MO: "monday", TU: "tuesday", WE: "wednesday", TH: "thursday", FR: "friday", SA: "saturday", SU: "sunday" } as const;
const CODES = Object.fromEntries(Object.entries(DAYS).map(([code, name]) => [name, code]));

/** Graph sends UTC times without an offset and with seven decimals. */
function instant(value: string): Date {
  return new Date(/[zZ]|[+-]\d\d:\d\d$/.test(value) ? value : `${value.slice(0, 19)}Z`);
}

export function fromGraphRecurrence(value: GraphRecurrence | null | undefined): RecurrenceSpec | null | undefined {
  if (!value) return null;
  const { pattern, range } = value;
  const end = {
    count: range.type === "numbered" ? range.numberOfOccurrences : undefined,
    until: range.type === "endDate" ? range.endDate : undefined,
  };
  if (pattern.type === "daily") return { freq: "daily", interval: pattern.interval, ...end };
  if (pattern.type === "weekly") {
    return { freq: "weekly", interval: pattern.interval, byDay: pattern.daysOfWeek?.map((day) => CODES[day.toLowerCase()]!), ...end };
  }
  if (pattern.type === "absoluteMonthly") return { freq: "monthly", interval: pattern.interval, ...end };
  if (pattern.type === "absoluteYearly") return { freq: "monthly", interval: pattern.interval * 12, ...end };
  return undefined;
}

function toGraphRecurrence(spec: RecurrenceSpec, draft: ExternalEventDraft): GraphRecurrence {
  const start = localParts(draft.startUtc, draft.timeZone);
  const yearly = spec.freq === "monthly" && spec.interval % 12 === 0;
  const pattern: GraphRecurrence["pattern"] =
    spec.freq === "daily"
      ? { type: "daily", interval: spec.interval }
      : spec.freq === "weekly"
        ? {
            type: "weekly",
            interval: spec.interval,
            firstDayOfWeek: "monday",
            daysOfWeek: (spec.byDay ?? [Object.keys(DAYS)[(start.weekday + 6) % 7]!]).map((code) => DAYS[code as keyof typeof DAYS]),
          }
        : yearly
          ? { type: "absoluteYearly", interval: spec.interval / 12, dayOfMonth: start.day, month: start.month }
          : { type: "absoluteMonthly", interval: spec.interval, dayOfMonth: start.day };
  return {
    pattern,
    range: {
      type: spec.count ? "numbered" : spec.until ? "endDate" : "noEnd",
      startDate: dayKeyInZone(draft.startUtc, draft.timeZone),
      recurrenceTimeZone: draft.timeZone,
      ...(spec.count ? { numberOfOccurrences: spec.count } : spec.until ? { endDate: spec.until } : {}),
    },
  };
}

export function fromGraph(item: GraphEvent, master?: GraphEvent): ExternalEvent | null {
  if (!item.start || !item.end || item.isCancelled || item["@removed"]) return null;
  // In change feeds an occurrence may carry only its times; the rest is on
  // the series.
  const source = item.subject === undefined && master ? { ...master, ...item } : item;
  const participants: ExternalEvent["participants"] = [];
  for (const attendee of source.attendees ?? []) {
    const address = attendee.emailAddress?.address?.toLowerCase();
    if (!address || attendee.type === "resource") continue;
    participants.push({
      emailAddress: address,
      name: attendee.emailAddress?.name || address,
      role: attendee.type === "optional" ? "optional" : "required",
      rsvp: RSVP[attendee.status?.response as keyof typeof RSVP] ?? "unknown",
    });
  }
  const organizer = source.organizer?.emailAddress?.address?.toLowerCase();
  if (participants.length > 0 && organizer) {
    const known = participants.find((person) => person.emailAddress === organizer);
    if (known) known.role = "organizer";
    else participants.push({ emailAddress: organizer, name: source.organizer?.emailAddress?.name || organizer, role: "organizer", rsvp: "accepted" });
  }
  return {
    providerEventId: item.id,
    etag: item["@odata.etag"] ?? null,
    title: source.subject?.trim() || "(No title)",
    description: source.body?.content?.trim() ?? "",
    location: source.location?.displayName ?? "",
    videoUrl: source.onlineMeeting?.joinUrl ?? null,
    startUtc: instant(item.start.dateTime),
    endUtc: instant(item.end.dateTime),
    isAllDay: Boolean(source.isAllDay),
    timeZone: "UTC",
    status: source.showAs === "tentative" ? "tentative" : "confirmed",
    showAsBusy: source.showAs !== "free" && source.showAs !== "workingElsewhere",
    isPrivate: source.sensitivity === "private" || source.sensitivity === "confidential",
    participants,
    seriesId: item.type === "seriesMaster" ? null : (item.seriesMasterId ?? null),
    originalStartUtc: item.originalStart ? instant(item.originalStart) : null,
    recurrence: item.type === "seriesMaster" ? fromGraphRecurrence(item.recurrence) : null,
  };
}

function toGraph(draft: ExternalEventDraft) {
  const days = draft.isAllDay ? allDayRange(draft.startUtc, draft.endUtc, draft.timeZone) : null;
  const at = (value: Date): GraphTime => {
    // A series keeps its wall-clock time, so it is written in its own zone.
    if (!draft.recurrence) return { dateTime: value.toISOString().slice(0, 19), timeZone: "UTC" };
    const parts = localParts(value, draft.timeZone);
    const pad = (n: number) => String(n).padStart(2, "0");
    return {
      dateTime: `${parts.year}-${pad(parts.month)}-${pad(parts.day)}T${pad(parts.hour)}:${pad(parts.minute)}:00`,
      timeZone: draft.timeZone,
    };
  };
  return {
    subject: draft.title,
    body: { contentType: "text", content: draft.description },
    location: { displayName: draft.location },
    isAllDay: draft.isAllDay,
    start: days ? { dateTime: `${days.startKey}T00:00:00`, timeZone: draft.timeZone } : at(draft.startUtc),
    end: days ? { dateTime: `${days.endKey}T00:00:00`, timeZone: draft.timeZone } : at(draft.endUtc),
    showAs: draft.status === "tentative" ? "tentative" : draft.showAsBusy ? "busy" : "free",
    sensitivity: draft.isPrivate ? "private" : "normal",
    attendees: draft.participants.map((person) => ({
      type: person.optional ? "optional" : "required",
      emailAddress: { address: person.emailAddress, name: person.name },
    })),
    ...(draft.createVideo ? { isOnlineMeeting: true, onlineMeetingProvider: "teamsForBusiness" } : {}),
    ...(draft.recurrence === undefined
      ? {}
      : { recurrence: draft.recurrence ? toGraphRecurrence(draft.recurrence, draft) : null }),
  };
}

const written = (event: GraphEvent): WrittenEvent => ({
  providerEventId: event.id,
  etag: event["@odata.etag"] ?? null,
  videoUrl: event.onlineMeeting?.joinUrl ?? null,
});

async function allPages(ctx: AdapterContext, first: string) {
  const items: GraphEvent[] = [];
  let url: string | undefined = first;
  let deltaLink: string | null = null;
  while (url) {
    const page: { value?: GraphEvent[]; "@odata.nextLink"?: string; "@odata.deltaLink"?: string } = await providerJson(ctx, url, {
      headers: READ,
    });
    items.push(...(page.value ?? []));
    deltaLink = page["@odata.deltaLink"] ?? deltaLink;
    url = page["@odata.nextLink"];
    // Links come from the provider; the token must never go anywhere else.
    for (const link of [url, deltaLink]) {
      if (link && !link.startsWith("https://graph.microsoft.com/")) throw new ProviderError("rejected", "Unexpected paging address");
    }
  }
  return { items, deltaLink };
}

export const outlookCalendarAdapter: CalendarAdapter = {
  id: "outlook",
  invites: "always",

  async listCalendars(ctx) {
    const { value } = await providerJson<{
      value?: { id: string; name: string; isDefaultCalendar?: boolean; canEdit?: boolean }[];
    }>(ctx, `${GRAPH}/me/calendars?$top=100&$select=id,name,isDefaultCalendar,canEdit`);
    return (value ?? []).map((item) => ({
      externalCalendarId: item.id,
      displayName: item.name,
      isPrimary: Boolean(item.isDefaultCalendar),
      isWritable: item.canEdit !== false,
      timeZone: null,
    }));
  },

  async pull(ctx, calendarId, cursor, window) {
    const range = new URLSearchParams({ startDateTime: window.start.toISOString(), endDateTime: window.end.toISOString() });
    const { items, deltaLink } = await allPages(ctx, cursor ?? calendarUrl(calendarId, `/calendarView/delta?${range}`));
    const masters = new Map(items.filter((item) => item.type === "seriesMaster").map((item) => [item.id, item]));
    for (const item of items) {
      const seriesId = item.seriesMasterId;
      if (!seriesId || item.subject !== undefined || masters.has(seriesId)) continue;
      const master = await providerJson<GraphEvent>(ctx, eventUrl(calendarId, seriesId), { headers: READ }).catch(() => null);
      if (master) masters.set(seriesId, master);
    }
    return {
      changed: items
        .filter((item) => item.type !== "seriesMaster")
        .flatMap((item) => fromGraph(item, masters.get(item.seriesMasterId ?? "")) ?? []),
      deletedIds: items.filter((item) => item["@removed"] || item.isCancelled).map((item) => item.id),
      nextCursor: deltaLink,
      full: !cursor,
    };
  },

  async getEvent(ctx, calendarId, eventId) {
    try {
      return fromGraph(await providerJson<GraphEvent>(ctx, eventUrl(calendarId, eventId), { headers: READ }));
    } catch (error) {
      if (error instanceof ProviderError && error.code === "not-found") return null;
      throw error;
    }
  },

  async listInstances(ctx, calendarId, seriesId, window) {
    const range = new URLSearchParams({ startDateTime: window.start.toISOString(), endDateTime: window.end.toISOString() });
    const { items } = await allPages(ctx, `${eventUrl(calendarId, seriesId)}/instances?${range}`);
    return items.flatMap((item) => fromGraph(item) ?? []);
  },

  async createEvent(ctx, calendarId, draft, key) {
    // Graph returns the first event again when the transaction id repeats.
    const event = await providerJson<GraphEvent>(ctx, calendarUrl(calendarId, "/events"), {
      method: "POST",
      json: { ...toGraph(draft), transactionId: key },
    });
    return written(event);
  },

  async updateEvent(ctx, calendarId, eventId, draft, etag) {
    const event = await providerJson<GraphEvent>(ctx, eventUrl(calendarId, eventId), {
      method: "PATCH",
      headers: etag ? { "If-Match": etag } : undefined,
      json: toGraph(draft),
    });
    return written(event);
  },

  async deleteEvent(ctx, calendarId, eventId) {
    try {
      // For the organizer this also sends the cancellation to the guests.
      await providerFetch(ctx, eventUrl(calendarId, eventId), { method: "DELETE" });
    } catch (error) {
      if (!(error instanceof ProviderError && error.code === "not-found")) throw error;
    }
  },

  async findInstance(ctx, calendarId, seriesId, original) {
    const instances = await this.listInstances(ctx, calendarId, seriesId, {
      start: new Date(original.startUtc.getTime() - 86_400_000),
      end: new Date(original.startUtc.getTime() + 86_400_000),
    });
    const match = instances.find(
      (item) => (item.originalStartUtc ?? item.startUtc).getTime() === original.startUtc.getTime(),
    );
    return match?.providerEventId ?? null;
  },

  async watch(ctx, calendarId, channel) {
    const expiresAt = new Date(Date.now() + SUBSCRIPTION_MS);
    const created = await providerJson<{ id: string }>(ctx, `${GRAPH}/subscriptions`, {
      method: "POST",
      json: {
        changeType: "created,updated,deleted",
        resource: `me/calendars/${calendarId}/events`,
        notificationUrl: channel.url,
        lifecycleNotificationUrl: channel.url,
        expirationDateTime: expiresAt.toISOString(),
        clientState: channel.secret,
        latestSupportedTlsVersion: "v1_2",
      },
    });
    return { watchId: created.id, resourceId: null, expiresAt };
  },

  async unwatch(ctx, watch) {
    await providerFetch(ctx, `${GRAPH}/subscriptions/${encodeURIComponent(watch.watchId)}`, { method: "DELETE" });
  },
};
