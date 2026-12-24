import { addMonths } from "@/lib/calendar/layout";
import { timeOffName, type CalendarEventView, type CalendarListEntry, type CalendarViewMode } from "@/lib/calendar/model";
import { dayKeyMinuteToUtc, shiftDayKey } from "@/lib/calendar/tz";
import { livekitConfigured } from "@/lib/server/meetings/livekit";
import { zoomConnected } from "@/lib/server/conferencing/connections";
import { prisma } from "@/lib/server/db";
import { appUrl, ensureDefaultProfile, ensureSchedulingPreference, parseReminderMinutes } from "./context";
import { mailAccountFor } from "./mail";
import { mailServiceReady } from "@/lib/server/mail/service";
import { calendarProviderOptions, type CalendarProviderOption } from "./providers/registry";
import { getSyncIssues } from "./push";
import { getCalendars, getRangeOccurrences, type CalendarAccountView } from "./queries";

/** Everything the calendar page needs to draw its first frame. */

export interface CalendarSettings {
  timeZone: string;
  /** False until the user, or their first visit, chose a zone. */
  timeZoneSet: boolean;
  defaultView: CalendarViewMode;
  defaultDurationMinutes: number;
  defaultReminders: number[];
  defaultCalendarId: string | null;
  hours: { weekday: number; startMinute: number; endMinute: number }[];
  hoursTimeZone: string;
  providers: CalendarProviderOption[];
  /** The built-in video rooms are set up on this server. */
  nativeVideo: boolean;
  /** The user's Zoom account makes links for events. */
  zoom: boolean;
  /** Invitations can go out as mail. */
  canMail: boolean;
  /** The mailbox is the development sample: nothing sent from it leaves the app. */
  sampleMail: boolean;
  bookingPath: string | null;
}

export interface SyncIssue {
  eventId: string;
  title: string;
  status: string;
  message: string | null;
}

export interface CalendarFeed {
  occurrences: CalendarEventView[];
  calendars: CalendarListEntry[];
  accounts: CalendarAccountView[];
  issues: SyncIssue[];
  /** Blocked in scheduling settings: not events, but nothing is offered then. */
  timeOff: TimeOffView[];
}

export interface TimeOffView {
  id: string;
  name: string;
  startUtc: string;
  endUtc: string;
}

export async function getCalendarSettings(userId: string): Promise<CalendarSettings> {
  const [preference, profile, mailbox, types, zoom] = await Promise.all([
    ensureSchedulingPreference(userId),
    ensureDefaultProfile(userId),
    mailAccountFor(userId),
    prisma.meetingType.count({ where: { userId, isActive: true, archivedAt: null, visibility: "public" } }),
    zoomConnected(userId),
  ]);
  return {
    timeZone: preference.timeZone,
    timeZoneSet: preference.timeZoneSetAt !== null,
    defaultView: preference.defaultView as CalendarViewMode,
    defaultDurationMinutes: preference.defaultDurationMinutes,
    defaultReminders: parseReminderMinutes(preference.defaultReminders),
    defaultCalendarId: preference.defaultCalendarId,
    hours: profile.rules.map(({ weekday, startMinute, endMinute }) => ({ weekday, startMinute, endMinute })),
    hoursTimeZone: profile.timeZone ?? preference.timeZone,
    providers: calendarProviderOptions(),
    nativeVideo: livekitConfigured(),
    zoom,
    canMail: (mailbox !== null || mailServiceReady()) && appUrl("/") !== null,
    sampleMail: mailbox?.provider === "dev" && !mailServiceReady(),
    bookingPath: types > 0 ? `/book/${preference.bookingSlug}` : null,
  };
}

export async function getCalendarFeed(user: { id: string; email: string }, start: Date, end: Date): Promise<CalendarFeed> {
  const [occurrences, { calendars, accounts }, issues, blocked] = await Promise.all([
    getRangeOccurrences(user.id, start, end, user.email),
    getCalendars(user.id),
    getSyncIssues(user.id),
    prisma.availabilityException.findMany({
      where: { userId: user.id, kind: { not: "free" }, startUtc: { lt: end }, endUtc: { gt: start } },
      orderBy: { startUtc: "asc" },
    }),
  ]);
  return {
    occurrences,
    calendars,
    accounts,
    issues: issues.map((issue) => ({
      eventId: issue.event.id,
      title: issue.event.title,
      status: issue.status,
      message: issue.lastError,
    })),
    timeOff: blocked.map((item) => ({ id: item.id, name: timeOffName(item), startUtc: item.startUtc.toISOString(), endUtc: item.endUtc.toISOString() })),
  };
}

/** The month around a day with a margin, so moving by a week needs no wait. */
export function feedWindow(dayKey: string, timeZone: string): { start: Date; end: Date } {
  const month = `${dayKey.slice(0, 7)}-01`;
  return {
    start: dayKeyMinuteToUtc(shiftDayKey(month, -14), 0, timeZone),
    end: dayKeyMinuteToUtc(shiftDayKey(addMonths(month, 1), 38), 0, timeZone),
  };
}
