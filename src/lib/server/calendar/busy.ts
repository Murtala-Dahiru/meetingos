import type { Prisma, PrismaClient } from "@prisma/client";
import { busySpan, expandRows, rangeWhere } from "./occurrences";

/**
 * Busy time of one user. Takes the client as an argument so a booking reads
 * the same data inside its transaction.
 */

type Tx = Prisma.TransactionClient | PrismaClient;

export interface BusyRow {
  eventId: string;
  occurrenceStartUtc: Date;
  startUtc: Date;
  endUtc: Date;
  title: string;
  isAllDay: boolean;
}

const DAY_MS = 86_400_000;

export async function loadBusyIntervals(
  tx: Tx,
  userId: string,
  rangeStart: Date,
  rangeEnd: Date,
  options: { excludeEventIds?: string[]; dayZone?: string; /** Saves a lookup where it is known. */ email?: string } = {},
): Promise<BusyRow[]> {
  // All-day events are re-anchored to `dayZone`, which can move them by a day.
  const from = new Date(rangeStart.getTime() - DAY_MS);
  const to = new Date(rangeEnd.getTime() + DAY_MS);
  const user = options.email ? { email: options.email } : await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
  const rows = await tx.calendarEvent.findMany({
    where: {
      deletedAt: null,
      status: { in: ["confirmed", "tentative"] },
      showAs: "busy",
      id: options.excludeEventIds?.length ? { notIn: options.excludeEventIds } : undefined,
      AND: [
        {
          OR: [
            { ownerUserId: userId },
            // Meetings of other people count once accepted.
            ...(user ? [{ participants: { some: { emailAddress: user.email.toLowerCase(), rsvp: "accepted" } } }] : []),
          ],
        },
        { OR: rangeWhere(from, to) },
      ],
      // A synced event the user declined at the provider doesn't block time.
      NOT: user
        ? { ownerUserId: userId, participants: { some: { emailAddress: user.email.toLowerCase(), rsvp: "declined" } } }
        : undefined,
    },
    select: {
      id: true,
      title: true,
      startUtc: true,
      endUtc: true,
      timeZone: true,
      isAllDay: true,
      recurrenceFreq: true,
      recurrenceInterval: true,
      recurrenceByDay: true,
      recurrenceCount: true,
      recurrenceUntil: true,
      exceptions: { select: { seriesEventId: true, occurrenceStartUtc: true, kind: true, patchJson: true } },
    },
  });

  return expandRows(rows, rows.flatMap((row) => row.exceptions), from, to)
    .map((occurrence) => ({
      ...busySpan(occurrence, options.dayZone ?? occurrence.row.timeZone),
      eventId: occurrence.row.id,
      occurrenceStartUtc: occurrence.occurrenceStartUtc,
      title: occurrence.patch.title ?? occurrence.row.title,
      isAllDay: occurrence.row.isAllDay,
    }))
    .filter((interval) => interval.startUtc < rangeEnd && interval.endUtc > rangeStart);
}
