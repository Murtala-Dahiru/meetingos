import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bookSlot, getBookingByToken } from "@/lib/server/booking/service";
import { storeCalendarTokens } from "@/lib/server/calendar/account-tokens";
import { disconnectCalendarAccount } from "@/lib/server/calendar/connections";
import { cancelEvent, createEvent, updateEvent } from "@/lib/server/calendar/operations";
import { getSyncIssues, retryPendingPushes } from "@/lib/server/calendar/push";
import { getRangeOccurrences } from "@/lib/server/calendar/queries";
import { syncCalendarAccount } from "@/lib/server/calendar/sync";
import { isGenuineNotification } from "@/lib/server/calendar/watch";
import { encryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { timing } from "@/lib/server/inbox/providers/http";
import { at, guest, makeBookable, makePerson, slotAt } from "./calendar-fixtures";
import { FakeGoogleCalendar } from "./fake-google-calendar";

/** The sync engine, the database and the Google adapter together. */

let google: FakeGoogleCalendar;
beforeEach(() => {
  vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID", "test-client");
  vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET", "test-secret");
  timing.sleep = async () => undefined;
  google = new FakeGoogleCalendar();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
afterAll(() => prisma.$disconnect());

async function connect(name: string) {
  const person = await makePerson(name);
  google.install(person.email);
  const account = await prisma.calendarAccount.create({
    data: { userId: person.id, provider: "google", externalAccountId: `google-${person.id}`, emailAddress: person.email, displayName: name, status: "connected" },
  });
  await storeCalendarTokens(account.id, { accessToken: "access", refreshToken: "refresh", expiresAt: new Date(Date.now() + 3_600_000), scopes: [] });
  const sync = async () => {
    const result = await syncCalendarAccount(person.id, account.id);
    if (!result.ok) throw new Error(result.message);
    return result.data;
  };
  await sync();
  const calendar = await prisma.calendar.findFirstOrThrow({ where: { calendarAccountId: account.id } });
  await prisma.schedulingPreference.update({ where: { userId: person.id }, data: { defaultCalendarId: calendar.id } });
  return { ...person, accountId: account.id, calendarId: calendar.id, sync };
}
const times = (start: Date, minutes = 60) => ({
  start: { dateTime: start.toISOString(), timeZone: "Africa/Lagos" },
  end: { dateTime: new Date(start.getTime() + minutes * 60_000).toISOString(), timeZone: "Africa/Lagos" },
});
const input = (calendarId: string, title: string, start: Date, extra: object = {}) => ({
  title,
  calendarId,
  timeZone: "Africa/Lagos",
  startUtc: start.toISOString(),
  endUtc: new Date(start.getTime() + 3_600_000).toISOString(),
  ...extra,
});
const must = <T>(result: { ok: true; data: T } | { ok: false; message: string }): T => {
  if (!result.ok) throw new Error(result.message);
  return result.data;
};

describe("calendar sync", () => {
  it("follows changes made in Google, and a booking follows its event", async () => {
    const host = await connect("Follow Host");
    await makeBookable(host.id);
    google.put("ext1", { summary: "Dentist", ...times(at(3, 9)) });
    expect(await host.sync()).toMatchObject({ upserted: 1 });

    // Busy in Google means not bookable here.
    expect((await bookSlot(host.slug, { ...guest("Blocked"), ...slotAt(at(3, 9)) })).ok).toBe(false);
    const booked = must(await bookSlot(host.slug, { ...guest("Visitor"), ...slotAt(at(3, 13)) }));
    const event = await prisma.calendarEvent.findFirstOrThrow({ where: { ownerUserId: host.id, source: "booking" } });
    expect(google.events.get(event.providerEventId!)).toMatchObject({ summary: "Call with Visitor" });

    google.put("ext1", { summary: "Dentist (moved)", ...times(at(3, 16)) });
    google.put(event.providerEventId!, times(at(4, 10)));
    await host.sync();
    const views = await getRangeOccurrences(host.id, at(2, 0), at(6, 0));
    expect(views.map((view) => [view.title, view.startUtc])).toEqual([
      ["Dentist (moved)", at(3, 16).toISOString()],
      ["Call with Visitor", at(4, 10).toISOString()],
    ]);
    expect((await getBookingByToken(booked.manageToken))?.booking.eventStartUtc).toEqual(at(4, 10));

    google.put(event.providerEventId!, { status: "cancelled" });
    google.put("ext1", { status: "cancelled" });
    expect(await host.sync()).toMatchObject({ removed: 2 });
    expect((await getBookingByToken(booked.manageToken))?.booking.status).toBe("cancelled");
    expect(await getRangeOccurrences(host.id, at(2, 0), at(6, 0))).toHaveLength(0);
  });

  it("does not repeat or duplicate its own changes, also after losing its position", async () => {
    const host = await connect("Echo Host");
    const id = must(await createEvent(host.id, input(host.calendarId, "Plan", at(3, 9)))).eventId;
    expect(google.events.size).toBe(1);
    expect(await host.sync()).toMatchObject({ upserted: 0, removed: 0 });
    must(await updateEvent(host.id, id, null, "all", { title: "Plan B" }));
    expect([...google.events.values()][0]).toMatchObject({ summary: "Plan B" });
    google.dropSyncTokens = true;
    google.put("other", { summary: "New", ...times(at(4, 9)) });
    expect(await host.sync()).toMatchObject({ upserted: 1, removed: 0 });
    expect(await prisma.calendarEvent.count({ where: { ownerUserId: host.id } })).toBe(2);
    must(await cancelEvent(host.id, id, null, "all"));
    expect([...google.events.values()][0]).toMatchObject({ status: "cancelled" });
  });

  it("keeps Google's version when both sides changed, and says so", async () => {
    const host = await connect("Conflict Host");
    const id = must(await createEvent(host.id, input(host.calendarId, "Budget", at(3, 9)))).eventId;
    const externalId = [...google.events.keys()][0]!;
    google.put(externalId, { summary: "Budget (Google)" });
    const result = await updateEvent(host.id, id, null, "all", { title: "Budget (mine)" });
    expect(result.ok && result.data.warnings.length).toBeGreaterThan(0);
    expect(google.events.get(externalId)).toMatchObject({ summary: "Budget (Google)" });
    expect(await getSyncIssues(host.id)).toEqual([expect.objectContaining({ status: "conflict" })]);
    await host.sync();
    expect(await prisma.calendarEvent.findUnique({ where: { id } })).toMatchObject({ title: "Budget (Google)" });
  });

  it("keeps a change made while Google is unreachable and sends it once later", async () => {
    const host = await connect("Offline Host");
    google.offline = true;
    const created = await createEvent(host.id, input(host.calendarId, "Offline", at(3, 9)));
    const id = must(created).eventId;
    expect(created.ok && created.data.warnings.length).toBeGreaterThan(0);
    expect(await getSyncIssues(host.id)).toEqual([expect.objectContaining({ status: "pending" })]);
    google.offline = false;
    await Promise.all([retryPendingPushes(host.id, host.accountId), retryPendingPushes(host.id, host.accountId)]);
    await host.sync();
    expect([...google.events.values()].map((row) => row.summary)).toEqual(["Offline"]);
    expect(await getSyncIssues(host.id)).toEqual([]);
    expect(await prisma.calendarEvent.findUnique({ where: { id } })).toMatchObject({ deletedAt: null });
  });

  it("sends a series with its exceptions and reads single dates changed in Google", async () => {
    const host = await connect("Series Host");
    const start = at(3, 9);
    const id = must(await createEvent(host.id, input(host.calendarId, "Daily", start, { recurrence: { freq: "daily", interval: 1, count: 4 } }))).eventId;
    const second = new Date(start.getTime() + 86_400_000);
    must(await updateEvent(host.id, id, second.toISOString(), "single", { title: "Daily, with guest" }));
    const seriesId = (await prisma.calendarEvent.findUniqueOrThrow({ where: { id } })).providerEventId!;
    const dateId = (date: Date) => `${seriesId}_${date.toISOString().replace(/[-:]|\.\d{3}/g, "")}`;
    expect(google.events.get(dateId(second))).toMatchObject({ summary: "Daily, with guest" });

    const third = new Date(start.getTime() + 2 * 86_400_000);
    const base = { recurringEventId: seriesId, originalStartTime: { dateTime: third.toISOString() }, summary: "Daily" };
    google.put(dateId(third), { ...base, ...times(new Date(third.getTime() + 3_600_000)) });
    await host.sync();
    const views = (await getRangeOccurrences(host.id, at(2, 0), at(9, 0))).filter((view) => view.id === id);
    expect(views.map((view) => [view.title, view.startUtc])).toEqual([
      ["Daily", start.toISOString()],
      ["Daily, with guest", second.toISOString()],
      ["Daily", new Date(third.getTime() + 3_600_000).toISOString()],
      ["Daily", new Date(start.getTime() + 3 * 86_400_000).toISOString()],
    ]);
    expect(await prisma.calendarEvent.count({ where: { ownerUserId: host.id, deletedAt: null } })).toBe(1);
  });

  it("refreshes an expired token, and asks to reconnect once access is withdrawn", async () => {
    const host = await connect("Revoked Host");
    google.put("ext", { summary: "Known", ...times(at(3, 9)) });
    google.tokenExpired = true;
    expect(await host.sync()).toMatchObject({ upserted: 1 });
    google.revoked = true;
    const failed = await syncCalendarAccount(host.id, host.accountId);
    expect(failed).toMatchObject({ ok: false, message: expect.stringContaining("Reconnect") });
    const account = await prisma.calendarAccount.findUniqueOrThrow({ where: { id: host.accountId } });
    expect(account).toMatchObject({ status: "needs-reconnect", accessTokenCipher: null });
    // What was read stays visible, and still blocks time.
    expect(await getRangeOccurrences(host.id, at(2, 0), at(5, 0))).toHaveLength(1);
    const calls = google.requests.length;
    expect((await syncCalendarAccount(host.id, host.accountId)).ok).toBe(false);
    expect(google.requests.length).toBe(calls);
  });

  it("runs once at a time, never for someone else, and leaves own events after disconnecting", async () => {
    const host = await connect("Disconnect Host");
    const other = await makePerson("Other");
    google.put("ext", { summary: "Imported", ...times(at(3, 9)) });
    must(await createEvent(host.id, input(host.calendarId, "Made here", at(3, 12))));
    const runs = await Promise.all([1, 2, 3].map(() => syncCalendarAccount(host.id, host.accountId)));
    expect(runs.filter((run) => run.ok && !run.data.skipped)).toHaveLength(1);
    expect((await syncCalendarAccount(other.id, host.accountId)).ok).toBe(false);
    expect((await disconnectCalendarAccount(other.id, host.accountId)).ok).toBe(false);

    const stored = await prisma.calendarAccount.findUniqueOrThrow({ where: { id: host.accountId } });
    expect(stored.refreshTokenCipher).not.toContain("refresh");
    expect((await disconnectCalendarAccount(host.id, host.accountId)).ok).toBe(true);
    expect(google.requests).toContain("POST /revoke");
    expect(await prisma.calendarAccount.count({ where: { id: host.accountId } })).toBe(0);
    const left = await prisma.calendarEvent.findMany({ where: { ownerUserId: host.id, deletedAt: null } });
    expect(left.map((event) => [event.title, event.calendarId])).toEqual([["Made here", null]]);
  });

  it("believes a notification only with the secret of its channel", () => {
    const calendar = { watchSecretCipher: encryptSecret("channel-secret") };
    expect(isGenuineNotification(calendar, "channel-secret")).toBe(true);
    for (const wrong of ["channel-secreT", "", null, undefined, 5]) expect(isGenuineNotification(calendar, wrong)).toBe(false);
    expect(isGenuineNotification({ watchSecretCipher: null }, "")).toBe(false);
  });
});
