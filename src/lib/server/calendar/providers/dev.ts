import { promises as fs } from "node:fs";
import path from "node:path";
import { randomKey } from "@/lib/server/crypto";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import type { AdapterContext, CalendarAdapter, ExternalEvent, ExternalEventDraft } from "./types";

/**
 * Development calendar: a file on this machine that behaves like a provider,
 * versions and conflicts included. Its content is labeled sample data and it
 * is not offered in production.
 */

const DATA_ROOT = path.join(process.cwd(), ".data", "dev-calendar");

interface StoredEvent {
  id: string;
  calendarExternalId: string;
  title: string;
  description: string;
  location: string;
  startUtc: string;
  endUtc: string;
  isAllDay: boolean;
  timeZone: string;
  status: "confirmed" | "tentative" | "cancelled";
  showAsBusy: boolean;
  participants: { emailAddress: string; name: string; rsvp: string }[];
  updatedAt: string;
}

const fileOf = (accountId: string) => path.join(DATA_ROOT, accountId, "events.json");

async function readEvents(accountId: string): Promise<StoredEvent[]> {
  try {
    return JSON.parse(await fs.readFile(fileOf(accountId), "utf8")) as StoredEvent[];
  } catch {
    return [];
  }
}

async function writeEvents(accountId: string, events: StoredEvent[]): Promise<void> {
  await fs.mkdir(path.dirname(fileOf(accountId)), { recursive: true });
  await fs.writeFile(fileOf(accountId), JSON.stringify(events, null, 2));
}

const toExternal = (event: StoredEvent): ExternalEvent => ({
  providerEventId: event.id,
  etag: event.updatedAt,
  title: event.title,
  description: event.description,
  location: event.location,
  videoUrl: null,
  startUtc: new Date(event.startUtc),
  endUtc: new Date(event.endUtc),
  isAllDay: event.isAllDay,
  timeZone: event.timeZone,
  status: event.status === "tentative" ? "tentative" : "confirmed",
  showAsBusy: event.showAsBusy,
  isPrivate: false,
  participants: event.participants.map((person) => ({
    emailAddress: person.emailAddress,
    name: person.name,
    role: "required",
    rsvp: person.rsvp as ExternalEvent["participants"][number]["rsvp"],
  })),
  seriesId: null,
  originalStartUtc: null,
  recurrence: null,
});

const fromDraft = (draft: ExternalEventDraft) => ({
  title: draft.title,
  description: draft.description,
  location: draft.location,
  startUtc: draft.startUtc.toISOString(),
  endUtc: draft.endUtc.toISOString(),
  isAllDay: draft.isAllDay,
  timeZone: draft.timeZone,
  status: draft.status,
  showAsBusy: draft.showAsBusy,
  participants: draft.participants.map((person) => ({ ...person, rsvp: "pending" })),
  updatedAt: `${new Date().toISOString()}#${randomKey(4)}`,
});

/** Seeds a realistic week of sample events for a freshly connected account. */
export async function seedDevCalendarFixtures(externalAccountId: string): Promise<number> {
  const existing = await readEvents(externalAccountId);
  if (existing.length > 0) return 0;

  const now = new Date();
  const day = (offset: number, hour: number, minute = 0) => {
    const date = new Date(now.getTime() + offset * 86_400_000);
    date.setUTCHours(hour, minute, 0, 0);
    return date;
  };
  const end = (start: Date, hours: number) => new Date(start.getTime() + hours * 3_600_000);

  const fixtures: StoredEvent[] = [
    {
      id: "dev-cal-standup",
      calendarExternalId: "primary",
      title: "Dev Calendar — Team standup",
      description: "Sample daily standup synced from the development calendar provider.",
      location: "",
      startUtc: day(1, 14).toISOString(),
      endUtc: end(day(1, 14), 0.5).toISOString(),
      isAllDay: false,
      timeZone: "UTC",
      status: "confirmed",
      showAsBusy: true,
      participants: [],
      updatedAt: now.toISOString(),
    },
    {
      id: "dev-cal-1on1",
      calendarExternalId: "primary",
      title: "Dev Calendar — 1:1 with Priya",
      description: "Sample one-on-one with RSVP data from the provider.",
      location: "Room 4",
      startUtc: day(2, 16).toISOString(),
      endUtc: end(day(2, 16), 1).toISOString(),
      isAllDay: false,
      timeZone: "UTC",
      status: "confirmed",
      showAsBusy: true,
      participants: [{ emailAddress: "priya@northwind.example", name: "Priya Nair", rsvp: "accepted" }],
      updatedAt: now.toISOString(),
    },
    {
      id: "dev-cal-client",
      calendarExternalId: "primary",
      title: "Dev Calendar — Client review (Halcyon)",
      description: "Sample client meeting; the provider reports a tentative response.",
      location: "Video call",
      startUtc: day(3, 15).toISOString(),
      endUtc: end(day(3, 15), 1.5).toISOString(),
      isAllDay: false,
      timeZone: "UTC",
      status: "confirmed",
      showAsBusy: true,
      participants: [
        { emailAddress: "marcus@halcyon.example", name: "Marcus Webb", rsvp: "tentative" },
      ],
      updatedAt: now.toISOString(),
    },
    {
      id: "dev-cal-focus",
      calendarExternalId: "primary",
      title: "Dev Calendar — Focus block",
      description: "Sample focus time marked busy.",
      location: "",
      startUtc: day(1, 9).toISOString(),
      endUtc: end(day(1, 9), 2).toISOString(),
      isAllDay: false,
      timeZone: "UTC",
      status: "confirmed",
      showAsBusy: true,
      participants: [],
      updatedAt: now.toISOString(),
    },
    {
      id: "dev-cal-offsite",
      calendarExternalId: "primary",
      title: "Dev Calendar — Team offsite",
      description: "Sample all-day event.",
      location: "Lisbon",
      startUtc: day(9, 0).toISOString(),
      endUtc: day(10, 0).toISOString(),
      isAllDay: true,
      timeZone: "UTC",
      status: "confirmed",
      showAsBusy: true,
      participants: [],
      updatedAt: now.toISOString(),
    },
    {
      id: "dev-cal-cancelled",
      calendarExternalId: "primary",
      title: "Dev Calendar — Cancelled planning sync",
      description: "Sample cancelled event exercising the provider's status mapping.",
      location: "",
      startUtc: day(4, 17).toISOString(),
      endUtc: end(day(4, 17), 1).toISOString(),
      isAllDay: false,
      timeZone: "UTC",
      status: "cancelled",
      showAsBusy: false,
      participants: [],
      updatedAt: now.toISOString(),
    },
  ];

  await writeEvents(externalAccountId, fixtures);
  return fixtures.length;
}

export const devCalendarAdapter: CalendarAdapter = {
  id: "dev",
  invites: "never",

  async listCalendars() {
    return [
      { externalCalendarId: "primary", displayName: "Development Calendar", isPrimary: true, isWritable: true, timeZone: "UTC" },
    ];
  },

  async pull(ctx, calendarId, _cursor, window) {
    const events = (await readEvents(ctx.externalAccountId)).filter((event) => event.calendarExternalId === calendarId);
    return {
      changed: events
        .filter((event) => event.status !== "cancelled")
        .map(toExternal)
        .filter((event) => event.startUtc < window.end && event.endUtc > window.start),
      deletedIds: events.filter((event) => event.status === "cancelled").map((event) => event.id),
      nextCursor: null,
      full: true,
    };
  },

  async getEvent(ctx, _calendarId, eventId) {
    const event = (await readEvents(ctx.externalAccountId)).find((item) => item.id === eventId);
    return event && event.status !== "cancelled" ? toExternal(event) : null;
  },

  async listInstances() {
    return [];
  },

  async createEvent(ctx: AdapterContext, calendarId, draft, key) {
    const events = await readEvents(ctx.externalAccountId);
    const id = `dev-cal-${key}`;
    const existing = events.find((event) => event.id === id);
    if (existing) return { providerEventId: id, etag: existing.updatedAt, videoUrl: null };
    // A series is stored as its first event: this provider has no recurrence.
    const stored = { id, calendarExternalId: calendarId, ...fromDraft(draft) };
    await writeEvents(ctx.externalAccountId, [...events, stored]);
    return { providerEventId: id, etag: stored.updatedAt, videoUrl: null };
  },

  async updateEvent(ctx, _calendarId, eventId, draft, etag) {
    const events = await readEvents(ctx.externalAccountId);
    const current = events.find((event) => event.id === eventId);
    if (!current) throw new ProviderError("not-found", "Not found");
    if (etag && current.updatedAt !== etag) throw new ProviderError("conflict", "Changed meanwhile");
    const next = { ...current, ...fromDraft(draft) };
    await writeEvents(ctx.externalAccountId, events.map((event) => (event.id === eventId ? next : event)));
    return { providerEventId: eventId, etag: next.updatedAt, videoUrl: null };
  },

  async deleteEvent(ctx, _calendarId, eventId) {
    const events = await readEvents(ctx.externalAccountId);
    await writeEvents(ctx.externalAccountId, events.filter((event) => event.id !== eventId));
  },

  async findInstance() {
    return null;
  },
};
