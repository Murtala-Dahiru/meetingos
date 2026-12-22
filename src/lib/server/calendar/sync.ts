/**
 * Calendar synchronization — connects accounts, pulls external events into
 * the local model (idempotent upserts by provider event id), pushes local
 * events to selected external calendars through CalendarProviderMapping
 * bookkeeping, and records sync health. Failures surface as mapping status
 * and account lastSyncError — never as silent success.
 */

import type { CalendarEvent } from "@prisma/client";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { writeAudit } from "@/lib/server/audit";
import { getCalendarAdapter } from "./providers/registry";
import type { AdapterContext } from "./providers/types";
import { seedDevCalendarFixtures } from "./providers/dev";

const PULL_PAST_DAYS = 60;
const PULL_FUTURE_DAYS = 180;

function adapterContext(account: {
  id: string;
  userId: string;
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
  accessTokenCipher: string | null;
  refreshTokenCipher: string | null;
}): AdapterContext {
  return {
    userId: account.userId,
    calendarAccountId: account.id,
    externalAccountId: account.externalAccountId,
    emailAddress: account.emailAddress,
    displayName: account.displayName,
    accessToken: account.accessTokenCipher ? decryptSecret(account.accessTokenCipher) : null,
    refreshToken: account.refreshTokenCipher ? decryptSecret(account.refreshTokenCipher) : null,
  };
}

/** Connects the development calendar (fixtures seeded, clearly labeled). */
export async function connectDevCalendarAccount(userId: string): Promise<
  { ok: true; accountId: string; synced: number } | { ok: false; message: string }
> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, message: "Account not found." };

  const externalAccountId = `dev-${user.email.toLowerCase()}`;
  const existing = await prisma.calendarAccount.findUnique({
    where: { userId_provider_externalAccountId: { userId, provider: "dev", externalAccountId } },
  });
  if (existing) {
    const result = await syncCalendarAccount(userId, existing.id);
    return { ok: true, accountId: existing.id, synced: result.ok ? result.data.upserted : 0 };
  }

  const seeded = await seedDevCalendarFixtures(externalAccountId);
  const account = await prisma.calendarAccount.create({
    data: {
      userId,
      provider: "dev",
      externalAccountId,
      emailAddress: user.email,
      displayName: "Development Calendar",
      status: "connected",
      colorToken: "brand",
      isDevelopment: true,
    },
  });

  const result = await syncCalendarAccount(userId, account.id);
  await writeAudit({
    userId,
    action: "calendar.account.connect",
    targetType: "calendarAccount",
    targetId: account.id,
    metadata: { provider: "dev", seeded },
  });
  return { ok: true, accountId: account.id, synced: result.ok ? result.data.upserted : 0 };
}

/** Stores OAuth tokens (encrypted) after the callback exchange. */
export async function storeCalendarTokens(
  accountId: string,
  tokens: { accessToken?: string; refreshToken?: string | null; expiresAt?: Date; scopes: string },
): Promise<void> {
  await prisma.calendarAccount.update({
    where: { id: accountId },
    data: {
      accessTokenCipher: tokens.accessToken ? encryptSecret(tokens.accessToken) : undefined,
      refreshTokenCipher: tokens.refreshToken ? encryptSecret(tokens.refreshToken) : undefined,
      tokenExpiresAt: tokens.expiresAt,
      grantedScopes: tokens.scopes,
      status: "connected",
      lastSyncError: null,
    },
  });
}

/**
 * Disconnects an account. Synced copies of external events are removed;
 * MeetingOS-authored events keep existing on the internal calendar.
 */
export async function disconnectCalendarAccount(
  userId: string,
  accountId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const account = await prisma.calendarAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) return { ok: false, message: "Calendar account not found." };

  const calendars = await prisma.calendar.findMany({ where: { calendarAccountId: accountId } });
  const calendarIds = calendars.map((calendar) => calendar.id);

  // Keep user-authored events; drop provider-synced copies.
  await prisma.calendarEvent.updateMany({
    where: { calendarId: { in: calendarIds }, provider: { not: "meetingos" } },
    data: { deletedAt: new Date(), status: "cancelled" },
  });
  await prisma.calendarEvent.updateMany({
    where: { calendarId: { in: calendarIds }, provider: "meetingos" },
    data: { calendarId: null, providerEventId: null },
  });
  await prisma.calendarProviderMapping.updateMany({
    where: { event: { calendarId: { in: calendarIds } } },
    data: { status: "failed", lastError: "Calendar disconnected", lastAttemptedAt: new Date() },
  });
  await prisma.calendarAccount.update({
    where: { id: accountId },
    data: { status: "disconnected", lastSyncError: null },
  });

  await writeAudit({
    userId,
    action: "calendar.account.disconnect",
    targetType: "calendarAccount",
    targetId: accountId,
    metadata: { provider: account.provider },
  });
  return { ok: true };
}

export interface SyncResult {
  upserted: number;
  removed: number;
  calendars: number;
}

/** Pulls external events for every calendar of an account. Idempotent. */
export async function syncCalendarAccount(
  userId: string,
  accountId: string,
  kind: "initial" | "incremental" = "incremental",
): Promise<{ ok: true; data: SyncResult } | { ok: false; message: string }> {
  const account = await prisma.calendarAccount.findFirst({
    where: { id: accountId, userId, status: { not: "disconnected" } },
  });
  if (!account) return { ok: false, message: "Calendar account not found." };

  const adapter = getCalendarAdapter(account.provider);
  if (!adapter.configured()) {
    await prisma.calendarAccount.update({
      where: { id: accountId },
      data: { lastSyncError: adapter.configurationHelp() },
    });
    return { ok: false, message: adapter.configurationHelp() };
  }

  const ctx = adapterContext(account);
  const now = new Date();
  const rangeStart = new Date(now.getTime() - PULL_PAST_DAYS * 86_400_000);
  const rangeEnd = new Date(now.getTime() + PULL_FUTURE_DAYS * 86_400_000);

  try {
    const externalCalendars = await adapter.listCalendars(ctx);
    let upserted = 0;
    let removed = 0;

    for (const external of externalCalendars) {
      const calendar = await prisma.calendar.upsert({
        where: {
          calendarAccountId_externalCalendarId: {
            calendarAccountId: account.id,
            externalCalendarId: external.externalCalendarId,
          },
        },
        create: {
          calendarAccountId: account.id,
          externalCalendarId: external.externalCalendarId,
          displayName: external.displayName,
          isPrimary: external.isPrimary,
          isWritable: external.isWritable,
        },
        update: { displayName: external.displayName, isWritable: external.isWritable },
      });

      const { events, nextCursor } = await adapter.listEvents(
        ctx,
        external.externalCalendarId,
        rangeStart,
        rangeEnd,
        kind === "incremental" ? calendar.syncToken : null,
      );

      const seenProviderIds = new Set<string>();
      for (const externalEvent of events) {
        seenProviderIds.add(externalEvent.providerEventId);
        const where = {
          calendarId_providerEventId: {
            calendarId: calendar.id,
            providerEventId: externalEvent.providerEventId,
          },
        };
        const existing = await prisma.calendarEvent.findUnique({ where });
        let targetEventId = existing?.id;
        const data = {
          title: externalEvent.title,
          description: externalEvent.description,
          location: externalEvent.location,
          startUtc: externalEvent.startUtc,
          endUtc: externalEvent.endUtc,
          isAllDay: externalEvent.isAllDay,
          timeZone: externalEvent.timeZone,
          status: externalEvent.status,
          showAs: externalEvent.showAsBusy ? "busy" : "free",
        };
        if (existing) {
          await prisma.calendarEvent.update({ where: { id: existing.id }, data });
          // Refresh provider-confirmed RSVP state.
          await prisma.eventParticipant.deleteMany({
            where: { eventId: existing.id, role: { not: "organizer" } },
          });
        } else {
          const created = await prisma.calendarEvent.create({
            data: {
              // Events from a personal provider calendar are personal data.
              orgId: await personalOrgFor(userId),
              ownerUserId: userId,
              calendarId: calendar.id,
              provider: account.provider,
              providerEventId: externalEvent.providerEventId,
              source: "sync",
              ...data,
            },
            select: { id: true },
          });
          targetEventId = created.id;
        }
        const targetId = targetEventId;
        if (externalEvent.participants.length && targetId) {
          await prisma.eventParticipant.createMany({
            data: externalEvent.participants.map((participant) => ({
              eventId: targetId,
              emailAddress: participant.emailAddress,
              name: participant.name,
              role: "required",
              rsvp: participant.rsvp,
              rsvpSource: "provider" as const,
              rsvpAt: participant.rsvp === "unknown" || participant.rsvp === "pending" ? null : new Date(),
            })),
          });
        }
        if (existing?.status !== externalEvent.status) upserted += 1;
        else if (!existing) upserted += 1;
      }

      // A full (non-incremental) pull that omits previously synced events
      // means they were deleted on the provider — tombstone them.
      if (kind === "initial" && !nextCursor) {
        const local = await prisma.calendarEvent.findMany({
          where: { calendarId: calendar.id, deletedAt: null, provider: account.provider },
          select: { id: true, providerEventId: true },
        });
        for (const row of local) {
          if (row.providerEventId && !seenProviderIds.has(row.providerEventId)) {
            await prisma.calendarEvent.update({
              where: { id: row.id },
              data: { deletedAt: new Date(), status: "cancelled" },
            });
            removed += 1;
          }
        }
      }

      await prisma.calendar.update({
        where: { id: calendar.id },
        data: {
          syncToken: nextCursor ?? calendar.syncToken,
          syncTokenUpdatedAt: nextCursor ? new Date() : calendar.syncTokenUpdatedAt,
          lastSyncedAt: new Date(),
          lastSyncError: null,
        },
      });
      await prisma.calendarSyncState.upsert({
        where: { calendarId: calendar.id },
        create: {
          calendarId: calendar.id,
          status: "ok",
          kind,
          lastRunAt: new Date(),
          fetched: events.length,
          upserted,
          removed,
        },
        update: {
          status: "ok",
          kind,
          lastRunAt: new Date(),
          fetched: events.length,
          upserted,
          removed,
        },
      });
    }

    await prisma.calendarAccount.update({
      where: { id: account.id },
      data: { lastSyncAt: new Date(), lastSyncError: null },
    });
    return { ok: true, data: { upserted, removed, calendars: externalCalendars.length } };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Sync failed";
    await prisma.calendarAccount.update({
      where: { id: account.id },
      data: { lastSyncError: message },
    });
    await prisma.calendarSyncState.updateMany({ data: { status: "failed", lastError: message, lastRunAt: new Date() } });
    return { ok: false, message };
  }
}

async function personalOrgFor(userId: string): Promise<string> {
  const { personalOrganizationId } = await import("@/lib/server/tenant");
  return personalOrganizationId(userId);
}

/**
 * Pushes a local event to its selected external calendar, tracking the
 * outcome in CalendarProviderMapping so an incomplete push is visible.
 */
export async function pushEventToProvider(
  userId: string,
  eventId: string,
): Promise<{ ok: true; providerEventId: string | null } | { ok: false; message: string }> {
  const event = await prisma.calendarEvent.findFirst({
    where: { id: eventId, ...ownedEventsWhere(userId) },
    include: { calendar: { include: { account: true } }, participants: true },
  });
  if (!event || !event.calendar) return { ok: false, message: "The event is not on an external calendar." };

  const account = event.calendar.account;
  if (account.userId !== userId) return { ok: false, message: "Not your calendar account." };
  const adapter = getCalendarAdapter(account.provider);
  if (!adapter.configured()) return { ok: false, message: adapter.configurationHelp() };

  const ctx = adapterContext(account);
  const draft = {
    title: event.title,
    description: event.description,
    location: event.location,
    startUtc: event.startUtc,
    endUtc: event.endUtc,
    isAllDay: event.isAllDay,
    timeZone: event.timeZone,
    participants: event.participants
      .filter((participant) => participant.role !== "organizer")
      .map((participant) => ({ emailAddress: participant.emailAddress, name: participant.name })),
  };

  let mapping = await prisma.calendarProviderMapping.findFirst({
    where: { eventId: event.id, provider: account.provider },
  });
  if (!mapping) {
    mapping = await prisma.calendarProviderMapping.create({
      data: {
        eventId: event.id,
        provider: account.provider,
        calendarId: event.calendar.id,
        direction: "push",
        status: "pending",
      },
    });
  }

  try {
    await prisma.calendarProviderMapping.update({
      where: { id: mapping.id },
      data: { status: "pending", attempts: { increment: 1 }, lastAttemptedAt: new Date(), lastError: null },
    });

    let providerEventId = event.providerEventId;
    if (providerEventId && mapping.providerEventId) {
      await adapter.updateEvent(ctx, event.calendar.externalCalendarId, providerEventId, draft);
    } else {
      const created = await adapter.createEvent(ctx, event.calendar.externalCalendarId, draft);
      providerEventId = created.providerEventId;
      await prisma.calendarEvent.update({
        where: { id: event.id },
        data: { providerEventId, provider: account.provider },
      });
    }
    await prisma.calendarProviderMapping.update({
      where: { id: mapping.id },
      data: { status: "synced", providerEventId, lastError: null },
    });
    return { ok: true, providerEventId };
  } catch (error) {
    const message = error instanceof Error ? error.message.slice(0, 300) : "Push failed";
    await prisma.calendarProviderMapping.update({
      where: { id: mapping.id },
      data: { status: "failed", lastError: message },
    });
    return { ok: false, message };
  }
}

/** Pending/failed mappings for the user (surfaced in the calendar UI). */
export async function getSyncIssues(userId: string) {
  return prisma.calendarProviderMapping.findMany({
    where: { event: { ...ownedEventsWhere(userId) }, status: { not: "synced" } },
    include: { event: { select: { id: true, title: true } } },
    orderBy: { updatedAt: "desc" },
    take: 20,
  });
}

/** Retry helper exposed through the UI. */
export async function retrySyncIssue(userId: string, eventId: string) {
  return pushEventToProvider(userId, eventId);
}

export type { CalendarEvent };
