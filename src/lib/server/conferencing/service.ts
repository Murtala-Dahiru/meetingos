import type { CalendarEvent, EventConference, Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { zoomContext } from "./connections";
import type { MeetingDraft } from "./types";
import { zoomAdapter } from "./zoom";

/**
 * Keeps the Zoom meeting of an event in line with the event.
 *
 * Like the calendar push, it states a wanted result and can be repeated: the
 * row says what Zoom has confirmed, and anything unconfirmed is retried. A
 * join link reaches the event, and so the guests, only after Zoom made it.
 */

const LEASE_MS = 90_000;
const PAUSES_MIN = [1, 2, 5, 15, 30, 60, 120, 240];

type EventRow = Pick<CalendarEvent, "title" | "startUtc" | "endUtc" | "timeZone" | "status" | "deletedAt" | "videoProvider" | "videoUrl" | "recurrenceFreq">;

/** A link the user pasted themselves is theirs: nothing is created for it. */
function wanted(event: EventRow, joinUrl: string | null): boolean {
  return event.videoProvider === "zoom" && event.status === "confirmed" && !event.deletedAt && (!event.videoUrl || event.videoUrl === joinUrl);
}

const draftOf = (event: EventRow): MeetingDraft => ({
  topic: event.title,
  startUtc: event.startUtc,
  endUtc: event.endUtc,
  timeZone: event.timeZone,
  repeats: event.recurrenceFreq !== null,
});

const keyOf = (event: EventRow) =>
  JSON.stringify([event.title, event.recurrenceFreq ? null : [event.startUtc.toISOString(), event.endUtc.toISOString(), event.timeZone], event.recurrenceFreq !== null]);

/** Call in the transaction that changed the event, then `syncConference`. */
export async function queueConference(tx: Prisma.TransactionClient, eventId: string): Promise<void> {
  const event = await tx.calendarEvent.findUnique({ where: { id: eventId }, include: { conference: true } });
  if (!event) return;
  const { conference } = event;
  const wants = wanted(event, conference?.joinUrl ?? null);
  if (!conference && !wants) return;
  if (conference?.status === "removed" && !wants) return;
  if (conference?.status === "ready" && wants && conference.syncedKey === keyOf(event)) return;
  const fresh = { status: "pending", attempts: 0, nextAttemptAt: new Date(), lastError: null };
  await tx.eventConference.upsert({ where: { eventId }, create: { eventId, provider: "zoom", ...fresh }, update: fresh });
}

export function describeConferenceError(error: unknown): string {
  if (!(error instanceof ProviderError)) return "Something went wrong while talking to Zoom.";
  switch (error.code) {
    case "auth":
      return "MeetingOS has no access to your Zoom account. Connect Zoom to continue.";
    case "forbidden":
      return "Zoom didn't allow this. Reconnect and accept the requested access.";
    case "rate-limited":
      return "Zoom is limiting requests. MeetingOS will try again.";
    case "unavailable":
      return "Zoom isn't responding. MeetingOS will try again.";
    default:
      return "Zoom refused to create the meeting.";
  }
}

export type ConferenceState = "none" | "ready" | "pending" | "failed" | "removed";

export async function syncConference(eventId: string): Promise<ConferenceState> {
  const now = new Date();
  const claimed = await prisma.eventConference.updateMany({
    where: { eventId, status: "pending", OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  const event = await prisma.calendarEvent.findUnique({ where: { id: eventId }, include: { conference: true } });
  const conference = event?.conference;
  if (!event || !conference) return "none";
  if (claimed.count !== 1) return conference.status as ConferenceState;

  const wants = wanted(event, conference.joinUrl);
  try {
    if (!wants) {
      if (conference.providerMeetingId) await zoomAdapter.remove(await zoomContext(event.ownerUserId), conference.providerMeetingId);
      await finish(conference, event, { status: "removed", providerMeetingId: null, joinUrl: null, syncedKey: "" }, null);
      return "removed";
    }
    const ctx = await zoomContext(event.ownerUserId);
    let meeting = conference.providerMeetingId && conference.joinUrl ? { providerMeetingId: conference.providerMeetingId, joinUrl: conference.joinUrl } : null;
    if (meeting) {
      try {
        await zoomAdapter.update(ctx, meeting.providerMeetingId, draftOf(event));
      } catch (error) {
        // Deleted at Zoom meanwhile: make a new one.
        if (!(error instanceof ProviderError && error.code === "not-found")) throw error;
        meeting = null;
      }
    }
    meeting ??= await zoomAdapter.create(ctx, draftOf(event));
    await finish(conference, event, { status: "ready", ...meeting, syncedKey: keyOf(event) }, meeting.joinUrl);
    return "ready";
  } catch (error) {
    const attempts = conference.attempts + 1;
    const mayRecover = !(error instanceof ProviderError) || error.retryable || error.code === "auth";
    const status = mayRecover && attempts <= PAUSES_MIN.length ? "pending" : "failed";
    const lastError = describeConferenceError(error);
    await prisma.eventConference.updateMany({
      where: { id: conference.id },
      data: {
        status,
        attempts,
        lastError,
        leaseUntil: null,
        nextAttemptAt: new Date(Date.now() + PAUSES_MIN[Math.min(attempts, PAUSES_MIN.length) - 1]! * 60_000),
      },
    });
    if (wants && (attempts === 1 || status === "failed")) {
      await prisma.notification
        .create({
          data: {
            userId: event.ownerUserId,
            kind: "calendar",
            title: `No Zoom link yet: ${event.title}`,
            body: status === "failed" ? `${lastError} It won't be tried again on its own.` : lastError,
            href: `/calendar/scheduling?tab=${error instanceof ProviderError && error.code === "auth" ? "connections" : "bookings"}`,
          },
        })
        .catch(() => undefined);
    }
    return status;
  }
}

/** Records the result; an event that changed meanwhile stays queued. */
async function finish(
  conference: EventConference,
  before: EventRow,
  result: { status: string; providerMeetingId: string | null; joinUrl: string | null; syncedKey: string },
  videoUrl: string | null,
) {
  await prisma.$transaction(async (tx) => {
    const event = await tx.calendarEvent.findUnique({ where: { id: conference.eventId } });
    if (!event) return;
    if (event.videoUrl !== videoUrl && (event.videoUrl === null || event.videoUrl === conference.joinUrl)) {
      await tx.calendarEvent.update({ where: { id: event.id }, data: { videoUrl } });
    }
    const changed = keyOf(event) !== keyOf(before) || event.status !== before.status || Boolean(event.deletedAt) !== Boolean(before.deletedAt);
    await tx.eventConference.updateMany({
      where: { id: conference.id },
      data: { ...result, ...(changed ? { status: "pending" } : {}), attempts: 0, nextAttemptAt: new Date(), leaseUntil: null, lastError: null },
    });
  });
}

/** Tries again what is due. Oldest first, bounded. */
export async function syncDueConferences(options: { userId?: string; limit?: number } = {}): Promise<string[]> {
  const now = new Date();
  const due = await prisma.eventConference.findMany({
    where: {
      status: "pending",
      nextAttemptAt: { lte: now },
      OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
      event: { ...(options.userId ? { ownerUserId: options.userId } : {}), endUtc: { gt: now } },
    },
    orderBy: { nextAttemptAt: "asc" },
    take: options.limit ?? 20,
    select: { eventId: true },
  });
  const ready: string[] = [];
  for (const { eventId } of due) if ((await syncConference(eventId)) === "ready") ready.push(eventId);
  return ready;
}

/** The host asks for another attempt now. */
export async function retryConference(userId: string, eventId: string): Promise<ConferenceState> {
  await prisma.eventConference.updateMany({
    where: { eventId, status: { in: ["pending", "failed"] }, event: { ownerUserId: userId } },
    data: { status: "pending", attempts: 0, nextAttemptAt: new Date() },
  });
  const owned = await prisma.calendarEvent.count({ where: { id: eventId, ownerUserId: userId } });
  return owned ? syncConference(eventId) : "none";
}

/** The meeting was deleted in Zoom itself: its link must not stay on show. */
export async function conferenceDeletedAtProvider(providerMeetingId: string): Promise<void> {
  const rows = await prisma.eventConference.findMany({
    where: { provider: "zoom", providerMeetingId, status: "ready" },
    include: { event: { select: { id: true, title: true, ownerUserId: true, videoUrl: true } } },
  });
  for (const row of rows) {
    await prisma.$transaction([
      prisma.eventConference.update({
        where: { id: row.id },
        data: { status: "failed", providerMeetingId: null, joinUrl: null, syncedKey: "", lastError: "The meeting was deleted in Zoom. Try again to make a new link." },
      }),
      prisma.calendarEvent.updateMany({ where: { id: row.event.id, videoUrl: row.joinUrl }, data: { videoUrl: null } }),
      prisma.booking.updateMany({ where: { eventId: row.event.id, status: "confirmed" }, data: { linkOwed: true } }),
      prisma.notification.create({
        data: {
          userId: row.event.ownerUserId,
          kind: "calendar",
          title: `Zoom link removed: ${row.event.title}`,
          body: "The meeting was deleted in Zoom. Make a new link, or cancel the meeting here.",
          href: "/calendar/scheduling?tab=bookings",
        },
      }),
    ]);
  }
}
