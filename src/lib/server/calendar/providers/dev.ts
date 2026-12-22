/**
 * Development calendar provider — a local, file-backed calendar that behaves
 * like a real provider (discovery, events, creates, updates, deletes) so the
 * full integration pipeline is exercised end-to-end without external
 * credentials. Its content is clearly labeled sample data, exactly like the
 * Phase 2 development mailbox.
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { randomKey } from "@/lib/server/crypto";
import type {
  AdapterContext,
  CalendarAdapter,
  ExternalEvent,
  ExternalEventDraft,
  ListEventsResult,
} from "./types";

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
  status: "confirmed" | "cancelled";
  showAsBusy: boolean;
  participants: { emailAddress: string; name: string; rsvp: string }[];
  updatedAt: string;
}

function accountDir(externalAccountId: string): string {
  return path.join(DATA_ROOT, externalAccountId);
}

async function readEvents(externalAccountId: string): Promise<StoredEvent[]> {
  try {
    const raw = await fs.readFile(path.join(accountDir(externalAccountId), "events.json"), "utf8");
    return JSON.parse(raw) as StoredEvent[];
  } catch {
    return [];
  }
}

async function writeEvents(externalAccountId: string, events: StoredEvent[]): Promise<void> {
  await fs.mkdir(accountDir(externalAccountId), { recursive: true });
  await fs.writeFile(path.join(accountDir(externalAccountId), "events.json"), JSON.stringify(events, null, 2));
}

function toStored(draft: ExternalEventDraft, calendarExternalId: string): StoredEvent {
  return {
    id: `dev-cal-${randomKey(10)}`,
    calendarExternalId,
    title: draft.title,
    description: draft.description,
    location: draft.location,
    startUtc: draft.startUtc.toISOString(),
    endUtc: draft.endUtc.toISOString(),
    isAllDay: draft.isAllDay,
    timeZone: draft.timeZone,
    status: "confirmed",
    showAsBusy: true,
    participants: draft.participants.map((participant) => ({
      emailAddress: participant.emailAddress,
      name: participant.name,
      rsvp: "pending",
    })),
    updatedAt: new Date().toISOString(),
  };
}

function toExternal(event: StoredEvent): ExternalEvent {
  return {
    providerEventId: event.id,
    calendarExternalId: event.calendarExternalId,
    title: event.title,
    description: event.description,
    location: event.location,
    startUtc: new Date(event.startUtc),
    endUtc: new Date(event.endUtc),
    isAllDay: event.isAllDay,
    timeZone: event.timeZone,
    status: event.status,
    showAsBusy: event.showAsBusy,
    participants: event.participants.map((participant) => ({
      emailAddress: participant.emailAddress,
      name: participant.name,
      rsvp: participant.rsvp as ExternalEvent["participants"][number]["rsvp"],
    })),
    updatedAt: new Date(event.updatedAt),
  };
}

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
      participants: [
        { emailAddress: "priya@northwind.example", name: "Priya Nair", rsvp: "accepted" },
      ],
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

  configured() {
    return true; // Local provider — no credentials needed.
  },
  configurationHelp() {
    return "The development calendar is always available.";
  },
  oauthStartUrl() {
    return null;
  },

  async listCalendars() {
    return [
      {
        externalCalendarId: "primary",
        displayName: "Development Calendar",
        isPrimary: true,
        isWritable: true,
      },
    ];
  },

  async listEvents(
    _ctx: AdapterContext,
    calendarExternalId: string,
    rangeStart: Date,
    rangeEnd: Date,
  ): Promise<ListEventsResult> {
    const events = await readEvents(_ctx.externalAccountId);
    return {
      events: events
        .filter((event) => event.calendarExternalId === calendarExternalId)
        .filter((event) => {
          const start = new Date(event.startUtc);
          const end = new Date(event.endUtc);
          return start <= rangeEnd && end >= rangeStart;
        })
        .map(toExternal),
      nextCursor: null,
    };
  },

  async createEvent(ctx, calendarExternalId, draft) {
    const events = await readEvents(ctx.externalAccountId);
    const stored = toStored(draft, calendarExternalId);
    events.push(stored);
    await writeEvents(ctx.externalAccountId, events);
    return { providerEventId: stored.id };
  },

  async updateEvent(ctx, _calendarExternalId, providerEventId, draft) {
    const events = await readEvents(ctx.externalAccountId);
    const index = events.findIndex((event) => event.id === providerEventId);
    if (index === -1) throw new Error("Dev calendar event not found.");
    events[index] = {
      ...events[index]!,
      title: draft.title,
      description: draft.description,
      location: draft.location,
      startUtc: draft.startUtc.toISOString(),
      endUtc: draft.endUtc.toISOString(),
      timeZone: draft.timeZone,
      updatedAt: new Date().toISOString(),
    };
    await writeEvents(ctx.externalAccountId, events);
  },

  async deleteEvent(ctx, _calendarExternalId, providerEventId) {
    const events = await readEvents(ctx.externalAccountId);
    await writeEvents(
      ctx.externalAccountId,
      events.filter((event) => event.id !== providerEventId),
    );
  },
};
