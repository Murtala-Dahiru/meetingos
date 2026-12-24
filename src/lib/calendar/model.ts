/**
 * Calendar domain model — TypeScript unions validating the string columns
 * introduced in Phase 3 (SQLite has no enums), plus the view shapes the UI
 * renders. Mirrors the Phase 2 conventions in src/lib/inbox/model.ts.
 */

/* ─── Column unions ───────────────────────────────────────────────────────── */

export const CALENDAR_PROVIDERS = ["dev", "google", "outlook"] as const;
export type CalendarProvider = (typeof CALENDAR_PROVIDERS)[number];

export const CALENDAR_ACCOUNT_STATUSES = [
  "connected",
  "syncing",
  "needs-reconnect",
  "error",
  "disconnected",
] as const;
export type CalendarAccountStatus = (typeof CALENDAR_ACCOUNT_STATUSES)[number];

export const MEETING_KINDS = [
  "quick-call",
  "one-on-one",
  "client",
  "strategy",
  "consultation",
  "interview",
  "team",
  "custom",
  "other",
] as const;
export type MeetingKind = (typeof MEETING_KINDS)[number];

export const MEETING_KIND_LABELS: Record<MeetingKind, string> = {
  "quick-call": "Quick call",
  "one-on-one": "One-on-one",
  client: "Client meeting",
  strategy: "Strategy session",
  consultation: "Consultation",
  interview: "Interview",
  team: "Team meeting",
  custom: "Custom",
  other: "Other",
};

export const VIDEO_PROVIDERS = ["none", "meetingos", "google-meet", "teams", "zoom"] as const;
export type VideoProvider = (typeof VIDEO_PROVIDERS)[number];

export const VIDEO_PROVIDER_LABELS: Record<VideoProvider, string> = {
  none: "No video",
  meetingos: "MeetingOS room",
  "google-meet": "Google Meet",
  teams: "Microsoft Teams",
  zoom: "Zoom",
};

export const EVENT_STATUSES = ["confirmed", "tentative", "cancelled"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export const EVENT_VISIBILITIES = ["default", "private"] as const;
export type EventVisibility = (typeof EVENT_VISIBILITIES)[number];

export const SHOW_AS = ["busy", "free"] as const;
export type ShowAs = (typeof SHOW_AS)[number];

export const EVENT_SOURCES = ["user", "booking", "sync", "assistant", "inbox"] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

export const RECURRENCE_FREQS = ["daily", "weekly", "monthly"] as const;
export type RecurrenceFreq = (typeof RECURRENCE_FREQS)[number];

export const PARTICIPANT_ROLES = ["organizer", "required", "optional"] as const;
export type ParticipantRole = (typeof PARTICIPANT_ROLES)[number];

export const RSVP_STATES = ["accepted", "declined", "tentative", "pending", "unknown"] as const;
export type RsvpState = (typeof RSVP_STATES)[number];

export const RSVP_LABELS: Record<RsvpState, string> = {
  accepted: "Going",
  declined: "Not going",
  tentative: "Maybe",
  pending: "Awaiting response",
  unknown: "Unknown",
};

export const REMINDER_KINDS = ["minutes-before", "at-start"] as const;
export type ReminderKind = (typeof REMINDER_KINDS)[number];

export const BOOKING_STATUSES = ["pending", "confirmed", "declined", "expired", "cancelled", "rescheduled", "no-show"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

/** What to call a stretch the user blocked in their scheduling settings. */
export function timeOffName(item: { kind: string; title: string }): string {
  return item.title.trim() || ({ holiday: "Holiday", "time-off": "Time off" }[item.kind] ?? "Blocked");
}

export const AVAILABILITY_EXCEPTION_KINDS = ["busy", "free", "holiday", "time-off"] as const;
export type AvailabilityExceptionKind = (typeof AVAILABILITY_EXCEPTION_KINDS)[number];

export const MAPPING_STATUSES = ["pending", "synced", "failed"] as const;
export type MappingStatus = (typeof MAPPING_STATUSES)[number];

export const MEETING_RECORD_SOURCES = ["calendar", "inbox", "assistant", "manual"] as const;
export type MeetingRecordSource = (typeof MEETING_RECORD_SOURCES)[number];

/* ─── View shapes ─────────────────────────────────────────────────────────── */

export type CalendarViewMode = "day" | "week" | "month" | "agenda";

/** One rendered calendar row (an account's calendar or the internal one). */
export interface CalendarListEntry {
  id: string | null; // null = MeetingOS internal personal calendar
  accountId: string;
  accountProvider: CalendarProvider | "meetingos";
  accountName: string;
  displayName: string;
  colorToken: string;
  isPrimary: boolean;
  isHidden: boolean;
  isWritable: boolean;
  isDevelopment: boolean;
  lastSyncedAt: string | null;
  syncStatus: string;
}

export type InviteStatus = "none" | "queued" | "sent" | "failed";

/** Where a local change stands with the connected calendar provider. */
export type SyncState = "synced" | "pending" | "failed" | "conflict";

export interface RecurrenceView {
  freq: RecurrenceFreq;
  interval: number;
  byDay?: string[];
  count?: number;
  until?: string;
}

export interface ParticipantView {
  emailAddress: string;
  name: string;
  role: ParticipantRole;
  rsvp: RsvpState;
  rsvpSource: "provider" | "meetingos" | "unknown";
  inviteStatus: InviteStatus;
}

export interface ReminderView {
  id: string;
  kind: ReminderKind;
  minutesBefore: number | null;
  dueAt: string;
  deliveredAt: string | null;
}

/**
 * One renderable occurrence. Series events expand into occurrences keyed by
 * (eventId, occurrenceStartUtc); single events have occurrenceStartUtc ===
 * startUtc and isSeries false.
 */
export interface CalendarEventView {
  id: string;
  /** "guest": another person's meeting the viewer is invited to. */
  access: "owner" | "guest";
  /** False for guests and for calendars the provider shares read-only. */
  canEdit: boolean;
  myRsvp: RsvpState | null;
  colorToken: string;
  recurrence: RecurrenceView | null;
  /** Part of a series that is managed at the connected provider. */
  isProviderInstance: boolean;
  sync: { state: SyncState; message: string | null } | null;
  agenda: string[];
  occurrenceStartUtc: string;
  startUtc: string;
  endUtc: string;
  title: string;
  description: string;
  location: string;
  meetingKind: MeetingKind;
  videoProvider: VideoProvider;
  videoUrl: string | null;
  isAllDay: boolean;
  timeZone: string;
  showAs: ShowAs;
  status: EventStatus;
  visibility: EventVisibility;
  provider: CalendarProvider | "meetingos";
  source: EventSource;
  calendarId: string | null;
  calendarName: string | null;
  accountName: string | null;
  isDevelopment: boolean;
  isRecurring: boolean;
  isException: boolean;
  hasExceptions: boolean;
  conversationId: string | null;
  conversationSubject: string | null;
  meetingRecordId: string | null;
  bookingId: string | null;
  organizerName: string | null;
  organizerEmail: string | null;
  participants: ParticipantView[];
  reminders: ReminderView[];
}

/** Address of an event. A repeating event needs the date that is meant. */
export function eventHref(eventId: string, occurrenceStartUtc?: string | Date | null): string {
  const at = occurrenceStartUtc ? `&at=${encodeURIComponent(new Date(occurrenceStartUtc).toISOString())}` : "";
  return `/calendar?event=${eventId}${at}`;
}

/** Busy interval used by availability and free/busy lookups. */
export interface BusyInterval {
  startUtc: string;
  endUtc: string;
  showAs: ShowAs;
  visibility: EventVisibility;
}
