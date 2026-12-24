import { notifyPeople } from "@/lib/server/settings/notices";
import type { Prisma, PrismaClient } from "@prisma/client";
import { eventHref } from "@/lib/calendar/model";
import { formatInZone, minutesOfDayInZone } from "@/lib/calendar/tz";
import { prisma } from "@/lib/server/db";
import { expandRows, type ExceptionRow, type OccurrenceRow } from "./occurrences";

/**
 * Reminders. A row always points at one coming occurrence (`dueAt`). Delivery
 * claims the row first and creates the notification in the same transaction,
 * so parallel runs (several tabs, the scheduler) deliver once.
 *
 * Quiet hours hold a reminder until they end, unless the meeting itself
 * starts before then: waiting would make the reminder useless.
 */

type Tx = Prisma.TransactionClient | PrismaClient;
const HORIZON_MS = 400 * 86_400_000;

const leadMs = (reminder: { kind: string; minutesBefore: number | null }) =>
  reminder.kind === "at-start" ? 0 : (reminder.minutesBefore ?? 0) * 60_000;

/** The next occurrence that has not started yet, after `after`. */
export function nextOccurrenceAfter(row: OccurrenceRow, exceptions: ExceptionRow[], after: Date) {
  if (!row.recurrenceFreq) return row.startUtc > after ? { startUtc: row.startUtc, occurrenceStartUtc: row.startUtc, patch: {} as { title?: string } } : null;
  return (
    expandRows([row], exceptions, after, new Date(after.getTime() + HORIZON_MS)).find((item) => item.startUtc > after) ?? null
  );
}

/** Re-aims an event's reminders after its time, series or status changed. */
export async function scheduleReminders(tx: Tx, eventId: string, now = new Date()): Promise<void> {
  const event = await tx.calendarEvent.findUnique({ where: { id: eventId }, include: { reminders: true, exceptions: true } });
  if (!event || event.reminders.length === 0) return;
  const next = event.deletedAt || event.status === "cancelled" ? null : nextOccurrenceAfter(event, event.exceptions, now);
  if (!next) {
    await tx.eventReminder.updateMany({ where: { eventId, deliveredAt: null }, data: { deliveredAt: now } });
    return;
  }
  for (const reminder of event.reminders) {
    const dueAt = new Date(next.startUtc.getTime() - leadMs(reminder));
    if (reminder.dueAt.getTime() === dueAt.getTime()) continue;
    await tx.eventReminder.update({ where: { id: reminder.id }, data: { dueAt, deliveredAt: null } });
  }
}

/** The first reminders of an event that doesn't repeat. */
export async function createReminders(tx: Tx, event: { id: string; ownerUserId: string; startUtc: Date }, minutes: number[]): Promise<void> {
  const unique = [...new Set(minutes)];
  if (unique.length === 0) return;
  await tx.eventReminder.createMany({
    data: unique.map((value) => ({
      userId: event.ownerUserId,
      eventId: event.id,
      kind: value === 0 ? "at-start" : "minutes-before",
      minutesBefore: value === 0 ? null : value,
      dueAt: new Date(event.startUtc.getTime() - value * 60_000),
    })),
  });
}

export async function replaceReminders(
  tx: Tx,
  event: { id: string; ownerUserId: string; startUtc: Date },
  minutes: number[],
): Promise<void> {
  await tx.eventReminder.deleteMany({ where: { eventId: event.id } });
  if (minutes.length === 0) return;
  await createReminders(tx, event, minutes);
  await scheduleReminders(tx, event.id);
}

export function inQuietHours(
  preference: { timeZone: string; quietHoursEnabled: boolean; quietStartMinute: number; quietEndMinute: number },
  at: Date,
): boolean {
  if (!preference.quietHoursEnabled) return false;
  const minute = minutesOfDayInZone(at, preference.timeZone);
  const { quietStartMinute: start, quietEndMinute: end } = preference;
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end;
}

export function startsLabel(startUtc: Date, now: Date): string {
  const minutes = Math.round((startUtc.getTime() - now.getTime()) / 60_000);
  if (minutes < 1) return "is starting now";
  if (minutes < 60) return `starts in ${minutes} minute${minutes === 1 ? "" : "s"}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return `starts in ${hours} hour${hours === 1 ? "" : "s"}${rest ? ` ${rest} min` : ""}`;
  }
  const days = Math.round(hours / 24);
  return `starts in ${days} day${days === 1 ? "" : "s"}`;
}

/** Delivers what is due for one user, or for everyone (scheduler). */
export async function deliverDueReminders(userId?: string, now = new Date()): Promise<number> {
  const due = await prisma.eventReminder.findMany({
    where: { ...(userId ? { userId } : {}), deliveredAt: null, dueAt: { lte: now } },
    include: { event: { include: { exceptions: true } }, user: { select: { schedulingPreference: true } } },
    orderBy: { dueAt: "asc" },
    take: userId ? 50 : 500,
  });

  let delivered = 0;
  for (const reminder of due) {
    const { event } = reminder;
    const startUtc = new Date(reminder.dueAt.getTime() + leadMs(reminder));
    const claim = { where: { id: reminder.id, deliveredAt: null, dueAt: reminder.dueAt }, data: { deliveredAt: now } };
    // A few minutes of grace: "starting now" still helps just after the start.
    const missed = startUtc.getTime() < now.getTime() - 5 * 60_000;
    if (event.deletedAt || event.status === "cancelled" || missed) {
      await prisma.eventReminder.updateMany(claim);
    } else {
      const preference = reminder.user.schedulingPreference;
      if (preference && inQuietHours(preference, now) && !inQuietHours(preference, startUtc)) continue;
      const occurrence = event.recurrenceFreq
        ? nextOccurrenceAfter(event, event.exceptions, new Date(startUtc.getTime() - 1))
        : null;
      const title = occurrence?.patch.title ?? event.title;
      const zone = preference?.timeZone ?? event.timeZone;
      const sent = await prisma.$transaction(async (tx) => {
        if ((await tx.eventReminder.updateMany(claim)).count !== 1) return false;
        await notifyPeople("reminders", [{
          userId: reminder.userId,
          kind: "calendar",
          title: `${title} ${startsLabel(startUtc, now)}`,
          body: formatInZone(startUtc, zone, { weekday: "short", hour: "numeric", minute: "2-digit" }),
          href: eventHref(event.id, occurrence?.occurrenceStartUtc),
        }], tx, now);
        return true;
      });
      if (sent) delivered += 1;
    }
    if (event.recurrenceFreq) {
      // Aim at the occurrence after this one.
      const next = nextOccurrenceAfter(event, event.exceptions, new Date(Math.max(startUtc.getTime(), now.getTime())));
      if (next) {
        await prisma.eventReminder.updateMany({
          where: { id: reminder.id, deliveredAt: now },
          data: { dueAt: new Date(next.startUtc.getTime() - leadMs(reminder)), deliveredAt: null },
        });
      }
    }
  }
  return delivered;
}
