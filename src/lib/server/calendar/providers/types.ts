/**
 * Calendar provider contract. Adapters translate between MeetingOS events
 * and an external calendar service. Adapters must be idempotent: the same
 * provider event synced twice updates one row (unique per calendar), and a
 * create retried after a network failure must never duplicate.
 */

export interface AdapterContext {
  userId: string;
  calendarAccountId: string;
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
  accessToken?: string | null;
  refreshToken?: string | null;
}

export interface ExternalCalendar {
  externalCalendarId: string;
  displayName: string;
  isPrimary: boolean;
  isWritable: boolean;
}

export interface ExternalParticipant {
  emailAddress: string;
  name: string;
  rsvp: "accepted" | "declined" | "tentative" | "pending" | "unknown";
}

export interface ExternalEvent {
  providerEventId: string;
  calendarExternalId: string;
  title: string;
  description: string;
  location: string;
  startUtc: Date;
  endUtc: Date;
  isAllDay: boolean;
  timeZone: string;
  status: "confirmed" | "cancelled";
  showAsBusy: boolean;
  participants: ExternalParticipant[];
  updatedAt: Date;
}

export interface ExternalEventDraft {
  title: string;
  description: string;
  location: string;
  startUtc: Date;
  endUtc: Date;
  isAllDay: boolean;
  timeZone: string;
  participants: { emailAddress: string; name: string }[];
}

export interface ListEventsResult {
  events: ExternalEvent[];
  nextCursor: string | null;
}

export interface CalendarAdapter {
  readonly id: "dev" | "google" | "outlook";
  /** True when the credentials this adapter needs are present. */
  configured(): boolean;
  /** The exact blocker to surface in the UI when unconfigured. */
  configurationHelp(): string;
  /** Authorization URL for the OAuth start route (null when not applicable). */
  oauthStartUrl(state: string): string | null;
  listCalendars(ctx: AdapterContext): Promise<ExternalCalendar[]>;
  listEvents(
    ctx: AdapterContext,
    calendarExternalId: string,
    rangeStart: Date,
    rangeEnd: Date,
    cursor?: string | null,
  ): Promise<ListEventsResult>;
  createEvent(
    ctx: AdapterContext,
    calendarExternalId: string,
    draft: ExternalEventDraft,
  ): Promise<{ providerEventId: string }>;
  updateEvent(
    ctx: AdapterContext,
    calendarExternalId: string,
    providerEventId: string,
    draft: ExternalEventDraft,
  ): Promise<void>;
  deleteEvent(ctx: AdapterContext, calendarExternalId: string, providerEventId: string): Promise<void>;
}

export class ProviderNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProviderNotConfiguredError";
  }
}
