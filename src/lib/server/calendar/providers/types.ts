import type { AdapterAccountContext } from "@/lib/inbox/providers/types";
import type { RecurrenceSpec } from "@/lib/server/calendar/recurrence";

/**
 * Calendar provider contract.
 *
 * Ownership rules, the same for every provider
 *  - An event on a connected calendar belongs to the provider. MeetingOS keeps
 *    a copy and the version (`etag`) that copy is based on.
 *  - Creating is idempotent: repeating a create with the same key returns the
 *    event made the first time.
 *  - Updating names the version it changes. If the event was changed at the
 *    provider meanwhile, the update fails with a "conflict" and the provider's
 *    version is kept.
 *  - Recurring events made elsewhere arrive as single instances. Recurring
 *    events made here are pushed as one series with its exceptions.
 */
export type CalendarProviderId = "dev" | "google" | "outlook";
export type AdapterContext = AdapterAccountContext;

export interface ExternalCalendar {
  externalCalendarId: string;
  displayName: string;
  isPrimary: boolean;
  isWritable: boolean;
  timeZone: string | null;
}

export interface ExternalParticipant {
  emailAddress: string;
  name: string;
  role: "organizer" | "required" | "optional";
  rsvp: "accepted" | "declined" | "tentative" | "pending" | "unknown";
}

export interface ExternalEvent {
  providerEventId: string;
  etag: string | null;
  title: string;
  description: string;
  location: string;
  videoUrl: string | null;
  startUtc: Date;
  endUtc: Date;
  isAllDay: boolean;
  timeZone: string;
  status: "confirmed" | "tentative";
  showAsBusy: boolean;
  isPrivate: boolean;
  participants: ExternalParticipant[];
  /** Series this instance belongs to, and the start the rule gave it. */
  seriesId: string | null;
  originalStartUtc: Date | null;
  /** Masters only. `undefined`: repeats in a way MeetingOS can't represent. */
  recurrence?: RecurrenceSpec | null;
}

export interface ExternalEventDraft {
  title: string;
  description: string;
  location: string;
  startUtc: Date;
  endUtc: Date;
  isAllDay: boolean;
  timeZone: string;
  status: "confirmed" | "tentative";
  showAsBusy: boolean;
  isPrivate: boolean;
  participants: { emailAddress: string; name: string; optional: boolean; rsvp: ExternalParticipant["rsvp"] }[];
  /** `undefined` for one occurrence, whose rule must be left alone. */
  recurrence: RecurrenceSpec | null | undefined;
  /** Ask the provider to add its own video meeting. */
  createVideo: boolean;
  /** Ask the provider to tell the guests. */
  notify: boolean;
}

export interface WrittenEvent {
  providerEventId: string;
  etag: string | null;
  videoUrl: string | null;
}

export interface PullResult {
  changed: ExternalEvent[];
  deletedIds: string[];
  nextCursor: string | null;
  /** True when `changed` is everything in the window, not just differences. */
  full: boolean;
}

export interface TimeWindow {
  start: Date;
  end: Date;
}

export interface CalendarAdapter {
  readonly id: CalendarProviderId;
  /** Outlook always mails guests itself; Google does so on request. */
  readonly invites: "always" | "on-request" | "never";
  listCalendars(ctx: AdapterContext): Promise<ExternalCalendar[]>;
  pull(ctx: AdapterContext, calendarId: string, cursor: string | null, window: TimeWindow): Promise<PullResult>;
  getEvent(ctx: AdapterContext, calendarId: string, eventId: string): Promise<ExternalEvent | null>;
  listInstances(ctx: AdapterContext, calendarId: string, seriesId: string, window: TimeWindow): Promise<ExternalEvent[]>;
  createEvent(ctx: AdapterContext, calendarId: string, draft: ExternalEventDraft, key: string): Promise<WrittenEvent>;
  updateEvent(
    ctx: AdapterContext,
    calendarId: string,
    eventId: string,
    draft: ExternalEventDraft,
    etag: string | null,
  ): Promise<WrittenEvent>;
  deleteEvent(ctx: AdapterContext, calendarId: string, eventId: string, options: { notify: boolean }): Promise<void>;
  /** Provider id of one occurrence, by the start its rule gives it. */
  findInstance(ctx: AdapterContext, calendarId: string, seriesId: string, original: { startUtc: Date; isAllDay: boolean; timeZone: string }): Promise<string | null>;
  watch?(ctx: AdapterContext, calendarId: string, channel: { id: string; secret: string; url: string }): Promise<{ watchId: string; resourceId: string | null; expiresAt: Date }>;
  unwatch?(ctx: AdapterContext, watch: { watchId: string; resourceId: string | null }): Promise<void>;
}
