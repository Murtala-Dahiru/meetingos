import type { Prisma } from "@prisma/client";
import { addDaysInZone } from "@/lib/calendar/tz";
import type { RsvpState } from "@/lib/calendar/model";
import { prisma } from "@/lib/server/db";
import { meetUrl } from "@/lib/server/meetings/guest-access";
import { livekitConfigured } from "@/lib/server/meetings/livekit";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { calendarContext, describeCalendarError } from "./account-tokens";
import { parsePatch } from "./occurrences";
import { getCalendarAdapter } from "./providers/registry";
import type { ExternalEventDraft } from "./providers/types";
import { decodeRecurrence } from "./recurrence";

/**
 * Sends local changes to the connected calendar.
 *
 * A push states the wanted result ("this event exists like so" or "it is
 * gone") instead of replaying an action, so repeating one after a failure or
 * a lost answer is harmless. The mapping row records whether the provider has
 * confirmed it; the interface shows anything unconfirmed.
 */

const pushInclude = {
  calendar: { include: { account: true } },
  participants: true,
  exceptions: true,
  meetingRecord: { select: { id: true } },
} satisfies Prisma.CalendarEventInclude;

export type PushResult =
  | { ok: true; pushed: boolean }
  | { ok: false; state: "pending" | "failed" | "conflict"; message: string };

const JOIN_LINE = /\n*^Join online: https:\/\/\S+$/m;

/**
 * Google and Outlook write the invitation themselves, so a room or pasted
 * link has to travel in the text. `stripJoinLine` removes it again on import.
 */
const withJoinLine = (text: string, url: string | null) => (url ? `${text}\n\nJoin online: ${url}`.trimStart() : text);
export const stripJoinLine = (text: string) => text.replace(JOIN_LINE, "").trimEnd();

/** Marks an event as changed here and not yet confirmed there. */
export async function queuePush(tx: Prisma.TransactionClient, event: { id: string; calendarId: string | null; provider: string }) {
  if (!event.calendarId) return;
  const calendar = await tx.calendar.findUnique({ where: { id: event.calendarId }, select: { account: { select: { provider: true } } } });
  if (!calendar) return;
  const updated = await tx.calendarProviderMapping.updateMany({
    where: { eventId: event.id, direction: "push" },
    data: { status: "pending", attempts: 0, lastError: null },
  });
  if (updated.count > 0) return;
  await tx.calendarProviderMapping.create({
    data: { eventId: event.id, provider: calendar.account.provider, calendarId: event.calendarId, direction: "push", status: "pending" },
  });
}

export async function pushEvent(userId: string, eventId: string): Promise<PushResult> {
  const event = await prisma.calendarEvent.findFirst({ where: { id: eventId, ownerUserId: userId }, include: pushInclude });
  const calendar = event?.calendar;
  if (!event || !calendar || calendar.account.userId !== userId) return { ok: true, pushed: false };
  const mapping = await prisma.calendarProviderMapping.findFirst({ where: { eventId, direction: "push" } });
  if (!mapping || mapping.status === "synced") return { ok: true, pushed: false };

  const { account, externalCalendarId } = calendar;
  const adapter = getCalendarAdapter(account.provider);
  const ctx = calendarContext(account);
  const guests = event.participants.filter((person) => person.role !== "organizer");
  const notify = guests.some((person) => person.inviteStatus !== "none");
  const joinUrl =
    event.videoProvider === "meetingos"
      ? event.meetingRecord && livekitConfigured()
        ? await meetUrl(event.meetingRecord.id)
        : null
      : event.videoUrl;
  const base: ExternalEventDraft = {
    title: event.title,
    description: withJoinLine(event.description, joinUrl),
    location: event.location,
    startUtc: event.startUtc,
    endUtc: event.endUtc,
    isAllDay: event.isAllDay,
    timeZone: event.timeZone,
    status: event.status === "tentative" ? "tentative" : "confirmed",
    showAsBusy: event.showAs === "busy",
    isPrivate: event.visibility === "private",
    participants: guests.map((person) => ({
      emailAddress: person.emailAddress,
      name: person.name,
      optional: person.role === "optional",
      rsvp: person.rsvp as RsvpState,
    })),
    // An instance of a series managed at the provider has no rule to send.
    recurrence: event.providerSeriesId ? undefined : decodeRecurrence(event),
    createVideo:
      !event.videoUrl &&
      ((event.videoProvider === "google-meet" && account.provider === "google") ||
        (event.videoProvider === "teams" && account.provider === "outlook")),
    notify,
  };

  try {
    if (event.deletedAt || event.status === "cancelled") {
      if (event.providerEventId) await adapter.deleteEvent(ctx, externalCalendarId, event.providerEventId, { notify });
    } else {
      const result = event.providerEventId
        ? await adapter.updateEvent(ctx, externalCalendarId, event.providerEventId, base, event.providerEtag)
        : await adapter.createEvent(ctx, externalCalendarId, base, event.id);
      // Written at once: if a later step fails, a retry must update this
      // event, not create a second one.
      await prisma.calendarEvent.update({
        where: { id: event.id },
        data: {
          providerEventId: result.providerEventId,
          providerEtag: result.etag,
          provider: account.provider,
          ...(result.videoUrl ? { videoUrl: result.videoUrl } : {}),
        },
      });

      for (const exception of base.recurrence ? event.exceptions : []) {
        const instanceId = await adapter.findInstance(ctx, externalCalendarId, result.providerEventId, {
          startUtc: exception.occurrenceStartUtc,
          isAllDay: event.isAllDay,
          timeZone: event.timeZone,
        });
        if (!instanceId) continue;
        if (exception.kind === "cancelled") {
          await adapter.deleteEvent(ctx, externalCalendarId, instanceId, { notify });
          continue;
        }
        const patch = parsePatch(exception.patchJson);
        const startUtc = patch.startUtc ? new Date(patch.startUtc) : exception.occurrenceStartUtc;
        const durationMs = event.endUtc.getTime() - event.startUtc.getTime();
        await adapter.updateEvent(
          ctx,
          externalCalendarId,
          instanceId,
          {
            ...base,
            title: patch.title ?? base.title,
            description: patch.description !== undefined ? withJoinLine(patch.description, joinUrl) : base.description,
            location: patch.location ?? base.location,
            startUtc,
            endUtc: patch.endUtc
              ? new Date(patch.endUtc)
              : event.isAllDay
                ? addDaysInZone(startUtc, Math.max(1, Math.round(durationMs / 86_400_000)), event.timeZone)
                : new Date(startUtc.getTime() + durationMs),
            recurrence: undefined,
            createVideo: false,
          },
          null,
        );
      }
      if (event.exceptions.length > 0) {
        // Instance edits change the series version.
        const current = await adapter.getEvent(ctx, externalCalendarId, result.providerEventId);
        if (current) await prisma.calendarEvent.update({ where: { id: event.id }, data: { providerEtag: current.etag } });
      }
      if (notify && adapter.invites !== "never") {
        await prisma.eventParticipant.updateMany({
          where: { eventId: event.id, inviteStatus: { in: ["queued", "failed"] } },
          data: { inviteStatus: "sent", inviteSentAt: new Date() },
        });
      }
    }
    // Only if nothing changed locally while the request was under way.
    await prisma.calendarProviderMapping.updateMany({
      where: { id: mapping.id, updatedAt: mapping.updatedAt },
      data: { status: "synced", lastError: null, lastAttemptedAt: new Date() },
    });
    return { ok: true, pushed: true };
  } catch (error) {
    const message = describeCalendarError(error);
    const retryable = error instanceof ProviderError && (error.retryable || error.code === "auth");
    const conflict = error instanceof ProviderError && error.code === "conflict";
    const state = conflict ? "conflict" : retryable ? "pending" : "failed";
    await prisma.calendarProviderMapping.updateMany({
      where: { id: mapping.id },
      data: { status: state, attempts: { increment: 1 }, lastError: message, lastAttemptedAt: new Date() },
    });
    if (conflict) {
      // Fetch the winning version with the next pull.
      await prisma.$transaction([
        prisma.calendarEvent.update({ where: { id: event.id }, data: { providerEtag: null } }),
        prisma.calendar.update({ where: { id: calendar.id }, data: { syncToken: null } }),
      ]);
    }
    return { ok: false, state, message };
  }
}

/** Repeats unconfirmed changes of one account (bounded, oldest first). */
export async function retryPendingPushes(userId: string, accountId: string): Promise<number> {
  const waiting = await prisma.calendarProviderMapping.findMany({
    where: {
      direction: "push",
      status: "pending",
      attempts: { lt: 12 },
      event: { ownerUserId: userId, calendar: { calendarAccountId: accountId } },
    },
    orderBy: { updatedAt: "asc" },
    take: 20,
    select: { eventId: true },
  });
  let done = 0;
  for (const { eventId } of waiting) if ((await pushEvent(userId, eventId)).ok) done += 1;
  return done;
}

/** Accepts the version of the connected calendar and clears the notice. */
export async function dismissSyncIssue(userId: string, eventId: string): Promise<void> {
  await prisma.calendarProviderMapping.updateMany({
    where: { eventId, direction: "push", status: "conflict", event: { ownerUserId: userId } },
    data: { status: "synced", lastError: null },
  });
}

export async function getSyncIssues(userId: string) {
  return prisma.calendarProviderMapping.findMany({
    where: { direction: "push", status: { not: "synced" }, event: { ownerUserId: userId } },
    select: { id: true, status: true, lastError: true, event: { select: { id: true, title: true, deletedAt: true } } },
    orderBy: { updatedAt: "desc" },
    take: 20,
  });
}

/** Manual retry. After a conflict this deliberately applies the local version. */
export async function retrySyncIssue(userId: string, eventId: string): Promise<PushResult> {
  await prisma.calendarProviderMapping.updateMany({
    where: { eventId, direction: "push", status: { in: ["failed", "conflict", "pending"] }, event: { ownerUserId: userId } },
    data: { status: "pending", attempts: 0 },
  });
  return pushEvent(userId, eventId);
}
