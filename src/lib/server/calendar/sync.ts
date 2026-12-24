import { randomUUID } from "node:crypto";
import type { Calendar, CalendarAccount, Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { mapLimited } from "@/lib/server/inbox/providers/http";
import { personalOrganizationId } from "@/lib/server/tenant";
import { calendarContext, describeCalendarError } from "./account-tokens";
import { getCalendarAdapter } from "./providers/registry";
import type { AdapterContext, CalendarAdapter, ExternalEvent, PullResult, TimeWindow } from "./providers/types";
import { retryPendingPushes, stripJoinLine } from "./push";
import { expandSeries } from "./recurrence";
import { scheduleReminders } from "./reminders";

/**
 * Pulls connected calendars into the local copy.
 *
 * - Incremental by default. A full pull runs first, when the provider drops
 *   our position, and once a day: it moves the window forward and finds
 *   anything a missed notification left behind.
 * - One run per account at a time, held by a lease in the database.
 * - The provider's version wins. A local change that has not reached the
 *   provider is kept until it is pushed, unless the event changed there too;
 *   then the provider's version replaces it and the owner is told.
 */

const PAST_MS = 60 * 86_400_000;
const FUTURE_MS = 365 * 86_400_000;
const FULL_EVERY_MS = 24 * 3_600_000;
const LEASE_MS = 3 * 60_000;

export interface SyncResult {
  upserted: number;
  removed: number;
  calendars: number;
  /** Another run was already in progress; nothing was done here. */
  skipped?: boolean;
}

const syncWindow = (now: Date): TimeWindow => ({
  start: new Date(now.getTime() - PAST_MS),
  end: new Date(now.getTime() + FUTURE_MS),
});

const COLORS = ["chart-2", "chart-3", "chart-4", "chart-5", "chart-6"];

function eventData(external: ExternalEvent) {
  return {
    title: external.title.slice(0, 500),
    description: stripJoinLine(external.description).slice(0, 20_000),
    location: external.location.slice(0, 500),
    // Without a link from the provider, one set here stays.
    ...(external.videoUrl
      ? { videoUrl: external.videoUrl, videoProvider: external.videoUrl.includes("meet.google.com") ? "google-meet" : "teams" }
      : {}),
    startUtc: external.startUtc,
    endUtc: external.endUtc,
    isAllDay: external.isAllDay,
    timeZone: external.timeZone,
    status: external.status,
    showAs: external.showAsBusy ? "busy" : "free",
    visibility: external.isPrivate ? "private" : "default",
    providerEtag: external.etag,
    providerSeriesId: external.seriesId,
    deletedAt: null,
  };
}

const participantData = (eventId: string, external: ExternalEvent) =>
  external.participants.map((person) => ({
    eventId,
    emailAddress: person.emailAddress,
    name: person.name,
    role: person.role,
    rsvp: person.rsvp,
    rsvpSource: "provider",
    rsvpAt: person.rsvp === "pending" || person.rsvp === "unknown" ? null : new Date(),
  }));

/** Things that hang off an event and must follow a change made elsewhere. */
async function followEvent(tx: Prisma.TransactionClient, eventId: string, startUtc: Date | null): Promise<void> {
  if (startUtc) {
    await tx.booking.updateMany({ where: { eventId, status: "confirmed" }, data: { eventStartUtc: startUtc } });
    await tx.meetingRecord.updateMany({ where: { calendarEventId: eventId }, data: { scheduledStartUtc: startUtc } });
  } else {
    await tx.booking.updateMany({ where: { eventId, status: "confirmed" }, data: { status: "cancelled" } });
    await tx.meetingRecord.updateMany({ where: { calendarEventId: eventId }, data: { status: "cancelled" } });
  }
  await scheduleReminders(tx, eventId);
}

async function removeEvents(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await prisma.calendarEvent.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date(), status: "cancelled" } });
  const attached = await prisma.calendarEvent.findMany({
    where: { id: { in: ids }, OR: [{ bookings: { some: {} } }, { reminders: { some: {} } }, { meetingRecord: { isNot: null } }] },
    select: { id: true },
  });
  for (const { id } of attached) await prisma.$transaction((tx) => followEvent(tx, id, null));
}

/** Brings a series that was made here in line with the provider's version. */
async function reconcileSeries(
  adapter: CalendarAdapter,
  ctx: AdapterContext,
  calendar: Calendar,
  seriesRowId: string,
  window: TimeWindow,
): Promise<"updated" | "removed"> {
  const row = await prisma.calendarEvent.findUniqueOrThrow({ where: { id: seriesRowId }, include: { exceptions: true } });
  const master = await adapter.getEvent(ctx, calendar.externalCalendarId, row.providerEventId!);
  if (!master) {
    await removeEvents([row.id]);
    return "removed";
  }
  if (master.recurrence === undefined || master.recurrence === null) {
    // It now repeats in a way MeetingOS can't express, or no longer repeats:
    // hand it back to the provider and import its instances on the next pull.
    await prisma.$transaction([
      prisma.calendarEvent.update({
        where: { id: row.id },
        data: { deletedAt: new Date(), providerEventId: null },
      }),
      prisma.calendar.update({ where: { id: calendar.id }, data: { syncToken: null } }),
    ]);
    return "removed";
  }

  const recurrence = master.recurrence;
  const instances = await adapter.listInstances(ctx, calendar.externalCalendarId, row.providerEventId!, window);
  const zone = master.timeZone === "UTC" ? row.timeZone : master.timeZone;
  const from = new Date(Math.max(window.start.getTime(), master.startUtc.getTime()));
  const expected = expandSeries({ startUtc: master.startUtc, endUtc: master.endUtc, timeZone: zone, recurrence }, from, window.end);
  const actual = new Map(instances.map((item) => [(item.originalStartUtc ?? item.startUtc).getTime(), item]));
  const exceptions: { occurrenceStartUtc: Date; kind: string; patchJson: string }[] = [];
  for (const { startUtc, durationMs } of expected) {
    if (startUtc < from || startUtc >= window.end) continue;
    const instance = actual.get(startUtc.getTime());
    if (!instance) {
      exceptions.push({ occurrenceStartUtc: startUtc, kind: "cancelled", patchJson: "{}" });
      continue;
    }
    const patch: Record<string, string> = {};
    if (instance.startUtc.getTime() !== startUtc.getTime()) patch.startUtc = instance.startUtc.toISOString();
    if (patch.startUtc || instance.endUtc.getTime() - instance.startUtc.getTime() !== durationMs) {
      patch.endUtc = instance.endUtc.toISOString();
    }
    for (const key of ["title", "location", "description"] as const) {
      if (instance[key] !== master[key]) patch[key] = key === "description" ? stripJoinLine(instance[key]) : instance[key];
    }
    if (Object.keys(patch).length > 0) {
      exceptions.push({ occurrenceStartUtc: startUtc, kind: "modified", patchJson: JSON.stringify(patch) });
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.calendarEvent.update({
      where: { id: row.id },
      data: {
        ...eventData(master),
        timeZone: zone,
        recurrenceFreq: recurrence.freq,
        recurrenceInterval: recurrence.interval,
        recurrenceByDay: recurrence.byDay?.join(",") ?? null,
        recurrenceCount: recurrence.count ?? null,
        recurrenceUntil: recurrence.until ?? null,
      },
    });
    await tx.eventException.deleteMany({
      where: { seriesEventId: row.id, occurrenceStartUtc: { gte: from, lt: window.end } },
    });
    if (exceptions.length) {
      await tx.eventException.createMany({ data: exceptions.map((item) => ({ ...item, seriesEventId: row.id })) });
    }
    await replaceParticipants(tx, row.id, master);
    await followEvent(tx, row.id, master.startUtc);
  });
  return "updated";
}


async function replaceParticipants(tx: Prisma.TransactionClient, eventId: string, external: ExternalEvent): Promise<void> {
  const current = await tx.eventParticipant.findMany({ where: { eventId } });
  const incoming = participantData(eventId, external);
  // Events made here list only the organizer locally until guests exist.
  const keep = incoming.length === 0 ? current.filter((person) => person.role === "organizer") : [];
  const wanted = new Map(incoming.map((person) => [person.emailAddress, person]));
  const gone = current.filter((person) => !wanted.has(person.emailAddress) && !keep.includes(person));
  if (gone.length) await tx.eventParticipant.deleteMany({ where: { id: { in: gone.map((person) => person.id) } } });
  for (const person of current) {
    const next = wanted.get(person.emailAddress);
    if (!next) continue;
    wanted.delete(person.emailAddress);
    if (person.rsvp === next.rsvp && person.role === next.role && person.name === next.name) continue;
    // A reply given through MeetingOS stays until the provider has a newer one.
    const known = next.rsvp === "pending" || next.rsvp === "unknown";
    await tx.eventParticipant.update({
      where: { id: person.id },
      data: {
        name: next.name,
        role: next.role,
        ...(known ? {} : { rsvp: next.rsvp, rsvpSource: "provider", rsvpAt: person.rsvp === next.rsvp ? person.rsvpAt : new Date() }),
      },
    });
  }
  if (wanted.size) await tx.eventParticipant.createMany({ data: [...wanted.values()], skipDuplicates: true });
}

async function applyPull(
  adapter: CalendarAdapter,
  ctx: AdapterContext,
  account: CalendarAccount,
  calendar: Calendar,
  pull: PullResult,
  window: TimeWindow,
): Promise<{ upserted: number; removed: number }> {
  let [upserted, removed] = [0, 0];
  const local = await prisma.calendarEvent.findMany({
    where: { calendarId: calendar.id, providerEventId: { not: null } },
    select: {
      id: true,
      providerEventId: true,
      providerEtag: true,
      recurrenceFreq: true,
      deletedAt: true,
      startUtc: true,
      endUtc: true,
      title: true,
      mappings: { where: { direction: "push" }, select: { id: true, status: true } },
    },
  });
  const byProviderId = new Map(local.map((row) => [row.providerEventId!, row]));
  const ownSeries = local.filter((row) => row.recurrenceFreq && !row.deletedAt);
  const unsent = (row: (typeof local)[number]) => row.mappings.some((mapping) => mapping.status === "pending" || mapping.status === "failed");

  const created: ExternalEvent[] = [];
  const updated: { row: (typeof local)[number]; external: ExternalEvent }[] = [];
  const touchedSeries = new Set<string>();
  for (const external of pull.changed) {
    const series = external.seriesId ? byProviderId.get(external.seriesId) : undefined;
    if (series?.recurrenceFreq && !series.deletedAt) {
      touchedSeries.add(series.id);
      continue;
    }
    const row = byProviderId.get(external.providerEventId);
    if (!row) created.push(external);
    else if (row.deletedAt && unsent(row)) continue; // our deletion is still on its way
    else if (row.providerEtag === null || row.providerEtag !== external.etag || row.deletedAt) updated.push({ row, external });
  }

  if (created.length) {
    const orgId = await personalOrganizationId(account.userId);
    const withIds = created.map((external) => ({ id: randomUUID(), external }));
    for (let offset = 0; offset < withIds.length; offset += 200) {
      const batch = withIds.slice(offset, offset + 200);
      const result = await prisma.calendarEvent.createManyAndReturn({
        data: batch.map(({ id, external }) => ({
          id,
          orgId,
          ownerUserId: account.userId,
          calendarId: calendar.id,
          provider: account.provider,
          providerEventId: external.providerEventId,
          source: "sync",
          ...eventData(external),
        })),
        skipDuplicates: true,
        select: { id: true },
      });
      const inserted = new Set(result.map((row) => row.id));
      const people = batch.filter(({ id }) => inserted.has(id)).flatMap(({ id, external }) => participantData(id, external));
      if (people.length) await prisma.eventParticipant.createMany({ data: people, skipDuplicates: true });
      upserted += result.length;
    }
  }

  await mapLimited(updated, 3, async ({ row, external }) => {
    if (unsent(row)) {
      if (external.etag === row.providerEtag) return; // unchanged there; our change will follow
      await prisma.calendarProviderMapping.updateMany({
        where: { eventId: row.id, direction: "push" },
        data: { status: "conflict", lastError: describeCalendarError(new ProviderError("conflict", "")) },
      });
      await prisma.notification.create({
        data: {
          userId: account.userId,
          kind: "sync",
          title: `“${external.title}” was changed in ${account.provider === "google" ? "Google Calendar" : "Outlook"}`,
          body: "Your own change hadn't been sent yet. The version from the connected calendar was kept.",
          href: `/calendar?event=${row.id}`,
        },
      });
    }
    await prisma.$transaction(async (tx) => {
      await tx.calendarEvent.update({ where: { id: row.id }, data: eventData(external) });
      await replaceParticipants(tx, row.id, external);
      if (row.startUtc.getTime() !== external.startUtc.getTime() || row.deletedAt) await followEvent(tx, row.id, external.startUtc);
    });
    upserted += 1;
  });

  const deleted = new Set(pull.deletedIds);
  const known = new Set(local.map((row) => row.providerEventId));
  // An unknown deleted id can be one occurrence of a series made here.
  if ([...deleted].some((id) => !known.has(id))) ownSeries.forEach((row) => touchedSeries.add(row.id));
  const gone = local.filter((row) => !row.deletedAt && !row.recurrenceFreq && deleted.has(row.providerEventId!)).map((row) => row.id);

  if (pull.full) {
    const seen = new Set(pull.changed.map((event) => event.providerEventId));
    for (const row of local) {
      if (row.deletedAt || seen.has(row.providerEventId!) || deleted.has(row.providerEventId!) || unsent(row)) continue;
      if (row.recurrenceFreq) touchedSeries.add(row.id);
      else if (row.endUtc > window.start && row.startUtc < window.end) gone.push(row.id);
    }
  }
  await removeEvents(gone);
  removed += gone.length;

  for (const id of touchedSeries) {
    const row = ownSeries.find((item) => item.id === id);
    if (!row || unsent(row)) continue;
    if ((await reconcileSeries(adapter, ctx, calendar, id, window)) === "removed") removed += 1;
    else upserted += 1;
  }
  return { upserted, removed };
}

async function syncOneCalendar(
  adapter: CalendarAdapter,
  ctx: AdapterContext,
  account: CalendarAccount,
  calendar: Calendar,
  forceFull: boolean,
): Promise<{ upserted: number; removed: number }> {
  const now = new Date();
  const window = syncWindow(now);
  const due = !calendar.fullSyncedAt || now.getTime() - calendar.fullSyncedAt.getTime() > FULL_EVERY_MS;
  const cursor = forceFull || due ? null : calendar.syncToken;
  const record = (state: { status: string; lastError: string | null; upserted?: number; removed?: number; fetched?: number }) => {
    const data = { ...state, kind: cursor ? "incremental" : "initial", lastRunAt: new Date() };
    return prisma.calendarSyncState.upsert({
      where: { calendarId: calendar.id },
      create: { calendarId: calendar.id, ...data },
      update: data,
    });
  };

  try {
    let pull: PullResult;
    try {
      pull = await adapter.pull(ctx, calendar.externalCalendarId, cursor, window);
    } catch (error) {
      // The provider forgot our position: start over from a full pull.
      if (!cursor || !(error instanceof ProviderError && error.code === "cursor-expired")) throw error;
      pull = await adapter.pull(ctx, calendar.externalCalendarId, null, window);
    }
    const result = await applyPull(adapter, ctx, account, calendar, pull, window);
    // Stored last: after a crash the same changes are simply read again.
    await prisma.calendar.update({
      where: { id: calendar.id },
      data: {
        syncToken: pull.nextCursor,
        syncTokenUpdatedAt: now,
        ...(pull.full ? { fullSyncedAt: now } : {}),
        lastSyncedAt: now,
        lastSyncError: null,
      },
    });
    await record({ status: "ok", lastError: null, fetched: pull.changed.length + pull.deletedIds.length, ...result });
    return result;
  } catch (error) {
    const message = describeCalendarError(error);
    await prisma.calendar.update({ where: { id: calendar.id }, data: { lastSyncError: message } });
    await record({ status: "failed", lastError: message });
    throw error;
  }
}

export async function syncCalendarAccount(
  userId: string,
  accountId: string,
  kind: "initial" | "incremental" = "incremental",
): Promise<{ ok: true; data: SyncResult } | { ok: false; message: string }> {
  const account = await prisma.calendarAccount.findFirst({
    where: { id: accountId, userId, status: { not: "disconnected" } },
  });
  if (!account) return { ok: false, message: "Calendar account not found." };
  if (account.status === "needs-reconnect") return { ok: false, message: describeCalendarError(new ProviderError("auth", "")) };

  const now = new Date();
  const lease = await prisma.calendarAccount.updateMany({
    where: { id: accountId, OR: [{ syncLeaseUntil: null }, { syncLeaseUntil: { lt: now } }] },
    data: { syncLeaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  if (lease.count !== 1) return { ok: true, data: { upserted: 0, removed: 0, calendars: 0, skipped: true } };

  const adapter = getCalendarAdapter(account.provider);
  const ctx = calendarContext(account);
  try {
    // Local changes first, so the pull that follows already contains them.
    await retryPendingPushes(userId, accountId).catch(() => undefined);

    const listed = await adapter.listCalendars(ctx);
    const existing = await prisma.calendar.findMany({ where: { calendarAccountId: accountId } });
    const vanished = existing.filter((item) => !listed.some((entry) => entry.externalCalendarId === item.externalCalendarId));
    for (const calendar of vanished) {
      const events = await prisma.calendarEvent.findMany({ where: { calendarId: calendar.id, deletedAt: null }, select: { id: true } });
      await removeEvents(events.map((event) => event.id));
      await prisma.calendar.delete({ where: { id: calendar.id } });
    }
    const calendars = await mapLimited(listed, 3, (entry) => {
      const data = {
        displayName: entry.displayName,
        isPrimary: entry.isPrimary,
        isWritable: entry.isWritable,
        timeZone: entry.timeZone,
      };
      return prisma.calendar.upsert({
        where: {
          calendarAccountId_externalCalendarId: { calendarAccountId: accountId, externalCalendarId: entry.externalCalendarId },
        },
        create: {
          calendarAccountId: accountId,
          externalCalendarId: entry.externalCalendarId,
          colorToken: COLORS[listed.indexOf(entry) % COLORS.length]!,
          ...data,
        },
        update: data,
      });
    });

    let firstError: unknown = null;
    const results = await mapLimited(calendars, 2, (calendar) =>
      syncOneCalendar(adapter, ctx, account, calendar, kind === "initial").catch((error: unknown) => {
        firstError ??= error;
        return { upserted: 0, removed: 0 };
      }),
    );
    if (firstError) throw firstError;
    await prisma.calendarAccount.updateMany({
      where: { id: accountId, status: { not: "disconnected" } },
      data: { status: "connected", lastSyncAt: new Date(), lastSyncError: null },
    });
    return {
      ok: true,
      data: {
        upserted: results.reduce((total, item) => total + item.upserted, 0),
        removed: results.reduce((total, item) => total + item.removed, 0),
        calendars: calendars.length,
      },
    };
  } catch (error) {
    const message = describeCalendarError(error);
    if (!(error instanceof ProviderError)) console.error("[calendar-sync] failed", error instanceof Error ? error.message : "unknown");
    await prisma.calendarAccount.updateMany({
      where: { id: accountId, status: { notIn: ["disconnected", "needs-reconnect"] } },
      data: { status: "error", lastSyncError: message },
    });
    await writeAudit({ userId, action: "calendar.account.sync", outcome: "error", targetType: "calendarAccount", targetId: accountId });
    return { ok: false, message };
  } finally {
    await prisma.calendarAccount.updateMany({ where: { id: accountId }, data: { syncLeaseUntil: null } });
  }
}

/**
 * Refreshes calendars that haven't been read for `maxAgeMs`, within a time
 * budget. Returns the accounts whose state is still not current, so callers
 * can say "may be incomplete" instead of presenting old data as confirmed.
 */
export async function refreshStaleCalendars(
  userId: string,
  options: { maxAgeMs: number; budgetMs: number },
): Promise<{ stale: { accountId: string; emailAddress: string }[] }> {
  const cutoff = new Date(Date.now() - options.maxAgeMs);
  const isCurrent = (account: Pick<CalendarAccount, "status" | "lastSyncAt">) =>
    account.status === "connected" && account.lastSyncAt !== null && account.lastSyncAt >= cutoff;
  const accounts = await prisma.calendarAccount.findMany({ where: { userId, status: { not: "disconnected" } } });
  const old = accounts.filter((account) => !isCurrent(account));
  if (old.length === 0) return { stale: [] };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(old.map((account) => syncCalendarAccount(userId, account.id).catch(() => undefined))),
    new Promise((resolve) => {
      timer = setTimeout(resolve, options.budgetMs);
    }),
  ]);
  clearTimeout(timer);
  const after = await prisma.calendarAccount.findMany({ where: { id: { in: old.map((account) => account.id) } } });
  return {
    stale: after
      .filter((account) => account.status !== "disconnected" && !isCurrent(account))
      .map(({ id, emailAddress }) => ({ accountId: id, emailAddress })),
  };
}

/** Accounts whose busy times can't be relied on right now (no provider calls). */
export async function staleAccounts(userId: string, maxAgeMs = 30 * 60_000) {
  return prisma.calendarAccount.findMany({
    where: {
      userId,
      status: { not: "disconnected" },
      OR: [{ status: { not: "connected" } }, { lastSyncAt: null }, { lastSyncAt: { lt: new Date(Date.now() - maxAgeMs) } }],
    },
    select: { id: true, emailAddress: true, provider: true, status: true, lastSyncAt: true },
  });
}

/** Scheduler entry: least recently synced accounts first, within a budget. */
export async function syncDueCalendars(options: { limit: number; budgetMs: number }): Promise<number> {
  const deadline = Date.now() + options.budgetMs;
  const accounts = await prisma.calendarAccount.findMany({
    where: {
      provider: { in: ["google", "outlook"] },
      status: { in: ["connected", "error"] },
      OR: [{ lastSyncAt: null }, { lastSyncAt: { lt: new Date(Date.now() - 5 * 60_000) } }],
    },
    orderBy: { lastSyncAt: { sort: "asc", nulls: "first" } },
    take: options.limit,
    select: { id: true, userId: true },
  });
  let done = 0;
  await mapLimited(accounts, 4, async (account) => {
    if (Date.now() > deadline) return;
    if ((await syncCalendarAccount(account.userId, account.id)).ok) done += 1;
  });
  return done;
}
