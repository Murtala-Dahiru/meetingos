import { deliverDueBookingWork } from "@/lib/server/booking/work";
import { deliverDueReminders } from "@/lib/server/calendar/reminders";
import { syncDueCalendars } from "@/lib/server/calendar/sync";
import { renewCalendarWatches } from "@/lib/server/calendar/watch";
import { cronRoute } from "@/lib/server/cron";
import { deliverDueFollowUps } from "@/lib/server/people/followups";

export const maxDuration = 60;

/**
 * Background work of the calendar for all users: reminders (follow-ups too), video links and
 * mail of bookings, sync and push channels. Call it every minute.
 * Overlapping calls are safe: reminders are claimed, syncs hold leases.
 */
export const GET = cronRoute("calendar", {
  reminders: () => deliverDueReminders(),
  followUps: () => deliverDueFollowUps(),
  bookings: () => deliverDueBookingWork(),
  synced: () => syncDueCalendars({ limit: 25, budgetMs: 35_000 }),
  watches: () => renewCalendarWatches(),
});
