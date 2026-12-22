/**
 * Reminder delivery — runs on authenticated activity (calendar/home load).
 * Reminders due within the window become in-app notifications; each row
 * delivers at most once (deliveredAt), series reminders re-arm for their
 * next occurrence, and quiet hours hold delivery until morning.
 */

import { prisma } from "@/lib/server/db";
import { nextOccurrences } from "./recurrence";
import { decodeRecurrence } from "./recurrence";
import { formatInZone, localParts, offsetLabel } from "@/lib/calendar/tz";

const QUIET_START_HOUR = 22;
const QUIET_END_HOUR = 7;

function inQuietHours(timeZone: string, at: Date): boolean {
  const hour = localParts(at, timeZone).hour;
  return hour >= QUIET_START_HOUR || hour < QUIET_END_HOUR;
}

/** Delivers due reminders; returns the number of notifications created. */
export async function deliverDueReminders(userId: string): Promise<number> {
  const preference = await prisma.schedulingPreference.findUnique({ where: { userId } });
  const timeZone = preference?.timeZone ?? "UTC";
  const now = new Date();

  const due = await prisma.eventReminder.findMany({
    where: { userId, deliveredAt: null, dueAt: { lte: now } },
    include: { event: true },
    take: 50,
  });

  let delivered = 0;
  for (const reminder of due) {
    const event = reminder.event;
    if (event.deletedAt || event.status === "cancelled") {
      await prisma.eventReminder.delete({ where: { id: reminder.id } });
      continue;
    }
    if (event.startUtc < now && event.endUtc < now) {
      // The occurrence passed while nobody was active — drop silently.
      await prisma.eventReminder.update({ where: { id: reminder.id }, data: { deliveredAt: now } });
      continue;
    }
    if (inQuietHours(timeZone, now)) continue; // hold until quiet hours end

    const label =
      reminder.kind === "at-start"
        ? "starts now"
        : `starts in ${reminder.minutesBefore} minute${reminder.minutesBefore === 1 ? "" : "s"}`;
    await prisma.notification.create({
      data: {
        userId,
        kind: "calendar",
        title: `${event.title} ${label}`,
        // timeZoneName is not combinable with dateStyle/timeStyle on this
        // runtime — append the offset explicitly instead.
        body: `${formatInZone(event.startUtc, event.timeZone, { dateStyle: "medium", timeStyle: "short" })} (${offsetLabel(event.timeZone, event.startUtc)})`,
        href: `/calendar?event=${event.id}`,
      },
    });
    await prisma.eventReminder.update({ where: { id: reminder.id }, data: { deliveredAt: now } });
    delivered += 1;
  }

  await rearmSeriesReminders(userId, now);
  return delivered;
}

/** Moves delivered series reminders to their next upcoming occurrence. */
async function rearmSeriesReminders(userId: string, now: Date): Promise<void> {
  const reminders = await prisma.eventReminder.findMany({
    where: { userId, deliveredAt: { not: null }, event: { recurrenceFreq: { not: null }, deletedAt: null, status: "confirmed" } },
    include: { event: true },
    take: 50,
  });
  for (const reminder of reminders) {
    const spec = decodeRecurrence(reminder.event);
    if (!spec) continue;
    const upcoming = nextOccurrences(
      {
        startUtc: reminder.event.startUtc,
        endUtc: reminder.event.endUtc,
        timeZone: reminder.event.timeZone,
        recurrence: spec,
      },
      now,
      1,
    );
    const next = upcoming[0];
    if (!next) continue;
    const dueAt =
      reminder.kind === "at-start"
        ? next.startUtc
        : new Date(next.startUtc.getTime() - (reminder.minutesBefore ?? 0) * 60_000);
    if (dueAt > now) {
      await prisma.eventReminder.update({
        where: { id: reminder.id },
        data: { dueAt, deliveredAt: null },
      });
    }
  }
}
