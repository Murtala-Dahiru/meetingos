import { syncDueConferences } from "@/lib/server/conferencing/service";
import { pushEvent, queuePush } from "@/lib/server/calendar/push";
import { prisma } from "@/lib/server/db";
import { clearExpiredRateLimits } from "@/lib/server/shared-rate-limit";
import { clearExpiredHolds } from "./holds";
import { deliverDueMessages, deliverOwedLinks } from "./messages";
import { expireRequests } from "./service";

/**
 * Everything about bookings that waits for a moment or for another service:
 * video links to create again, links owed to guests, reminders, retries and
 * unanswered requests. Every part claims its work, so runs may overlap. The
 * scheduler calls it for everyone; an open app calls it for its own user.
 */
export async function deliverDueBookingWork(options: { userId?: string } = {}): Promise<{ links: number; messages: number; expired: number }> {
  const { userId } = options;
  const ready = await syncDueConferences({ userId, limit: userId ? 3 : 15 });
  for (const eventId of ready) {
    // The calendar entry was written without the link; write it again.
    const event = await prisma.$transaction(async (tx) => {
      const row = await tx.calendarEvent.findUnique({ where: { id: eventId } });
      if (row) await queuePush(tx, row);
      return row;
    });
    if (event?.calendarId) await pushEvent(event.ownerUserId, event.id).catch(() => undefined);
  }
  const links = await deliverOwedLinks(userId);
  const expired = await expireRequests(userId);
  const messages = await deliverDueMessages({ userId, limit: userId ? 5 : 30 });
  if (!userId) await Promise.all([clearExpiredRateLimits(), clearExpiredHolds()]);
  return { links, messages, expired };
}
