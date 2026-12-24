import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AdapterAccountContext } from "@/lib/inbox/providers/types";
import { googleCalendarAdapter as google } from "@/lib/server/calendar/providers/google";
import { fromGraphRecurrence, outlookCalendarAdapter as outlook } from "@/lib/server/calendar/providers/outlook";
import type { ExternalEventDraft } from "@/lib/server/calendar/providers/types";
import { timing } from "@/lib/server/inbox/providers/http";

/**
 * Calendar adapters against mocked HTTP: how MeetingOS reads and writes the
 * documented formats. NOT evidence that a real Google or Outlook calendar
 * works; that needs an authorized account.
 */

const calls: { method: string; url: URL; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
const json = (body: unknown, status = 200, headers: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers });

function serve(...answers: (Response | ((url: URL) => Response))[]) {
  vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(input);
    calls.push({ method: init.method ?? "GET", url, headers: init.headers as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : {} });
    const next = answers.length > 1 ? answers.shift()! : answers[0]!;
    return typeof next === "function" ? next(url) : next.clone();
  });
}

const tokens = vi.fn(async (options?: { forceRefresh?: boolean }) => (options?.forceRefresh ? "fresh" : "stale"));
const account: AdapterAccountContext = {
  userId: "u",
  connectedAccountId: "a",
  externalAccountId: "x",
  emailAddress: "owner@example.com",
  displayName: "Owner",
  getAccessToken: tokens,
};
const window = { start: new Date("2026-10-01T00:00:00Z"), end: new Date("2027-10-01T00:00:00Z") };
const draft: ExternalEventDraft = {
  title: "Review",
  description: "",
  location: "",
  startUtc: new Date("2026-11-02T14:00:00Z"),
  endUtc: new Date("2026-11-02T15:00:00Z"),
  isAllDay: false,
  timeZone: "America/New_York",
  status: "confirmed",
  showAsBusy: true,
  isPrivate: false,
  participants: [
    { emailAddress: "ada@example.com", name: "Ada", optional: false, rsvp: "accepted" },
    { emailAddress: "ben@example.com", name: "Ben", optional: true, rsvp: "pending" },
  ],
  recurrence: null,
  createVideo: false,
  notify: true,
};

beforeEach(() => {
  calls.length = 0;
  tokens.mockClear();
  timing.sleep = async () => undefined;
});
afterEach(() => vi.unstubAllGlobals());

describe("Google Calendar", () => {
  it("reads all pages, all-day dates in the calendar's zone, and plain text", async () => {
    serve(
      json({
        timeZone: "Africa/Lagos",
        nextPageToken: "p2",
        items: [{ id: "a", etag: '"1"', status: "confirmed", summary: "Holiday", start: { date: "2026-12-25" }, end: { date: "2026-12-26" } }],
      }),
      json({
        timeZone: "Africa/Lagos",
        nextSyncToken: "s1",
        items: [
          {
            id: "b",
            status: "tentative",
            description: "Hi<br>there &amp; you",
            transparency: "transparent",
            start: { dateTime: "2026-11-02T09:00:00-05:00", timeZone: "America/New_York" },
            end: { dateTime: "2026-11-02T10:00:00-05:00" },
            organizer: { email: "Boss@Example.com" },
            attendees: [{ email: "me@example.com", responseStatus: "needsAction" }, { email: "room@resource.example.com", resource: true }],
          },
          { id: "gone", status: "cancelled" },
        ],
      }),
    );
    const pull = await google.pull(account, "primary", null, window);
    expect(pull).toMatchObject({ nextCursor: "s1", full: true, deletedIds: ["gone"] });
    const [holiday, meeting] = pull.changed;
    expect(holiday).toMatchObject({ isAllDay: true, timeZone: "Africa/Lagos", startUtc: new Date("2026-12-24T23:00:00Z"), endUtc: new Date("2026-12-25T23:00:00Z") });
    expect(meeting).toMatchObject({ title: "(No title)", description: "Hi\nthere & you", status: "tentative", showAsBusy: false, timeZone: "America/New_York" });
    expect(meeting!.participants.map((person) => [person.emailAddress, person.role, person.rsvp])).toEqual([
      ["me@example.com", "required", "pending"],
      ["boss@example.com", "organizer", "accepted"],
    ]);
  });

  it("continues from the sync token without a time range and reports an expired one", async () => {
    serve(json({ items: [], nextSyncToken: "s2" }), json({ error: { code: 410 } }, 410));
    await google.pull(account, "primary", "s1", window);
    expect(calls[0]!.url.searchParams.get("syncToken")).toBe("s1");
    expect(calls[0]!.url.searchParams.has("timeMin")).toBe(false);
    await expect(google.pull(account, "primary", "s2", window)).rejects.toMatchObject({ code: "cursor-expired" });
  });

  it("creates once: a repeated create returns the first event", async () => {
    serve(json({ error: {} }, 409), json({ id: "same", etag: '"7"', status: "confirmed" }));
    const result = await google.createEvent(account, "primary", { ...draft, createVideo: true }, "local-1");
    expect(result).toMatchObject({ providerEventId: "same", etag: '"7"' });
    expect(calls[0]!.url.searchParams.get("sendUpdates")).toBe("all");
    expect(String(calls[0]!.body.id)).toMatch(/^[a-v0-9]{5,}$/);
    expect(calls[1]!.url.pathname.endsWith(String(calls[0]!.body.id))).toBe(true);
  });

  it("updates only the version it knows and keeps the guests' answers", async () => {
    serve(json({ id: "e", etag: '"3"' }), json({ error: {} }, 412));
    await google.updateEvent(account, "primary", "e", { ...draft, recurrence: undefined, notify: false }, '"2"');
    const { headers, body, url } = calls[0]!;
    expect(headers["If-Match"]).toBe('"2"');
    expect(url.searchParams.get("sendUpdates")).toBe("none");
    expect((body.attendees as { responseStatus: string }[]).map((item) => item.responseStatus)).toEqual(["accepted", "needsAction"]);
    expect("recurrence" in body).toBe(false);
    await expect(google.updateEvent(account, "primary", "e", draft, '"2"')).rejects.toMatchObject({ code: "conflict" });
  });

  it("refreshes a rejected token once, waits out rate limits, and accepts 'already gone'", async () => {
    serve(json({}, 401), json({ error: { errors: [{ reason: "rateLimitExceeded" }] } }, 403), json({ items: [], nextSyncToken: "s" }));
    await google.pull(account, "primary", null, window);
    expect(calls.map((call) => call.headers.Authorization)).toEqual(["Bearer stale", "Bearer fresh", "Bearer fresh"]);
    serve(json({}, 410));
    await expect(google.deleteEvent(account, "primary", "e", { notify: true })).resolves.toBeUndefined();
    serve(json({}, 401));
    await expect(google.pull(account, "primary", null, window)).rejects.toMatchObject({ code: "auth" });
  });

  it("names one date of a series the way Google does", async () => {
    const original = { startUtc: new Date("2026-11-02T14:00:00Z"), isAllDay: false, timeZone: "America/New_York" };
    expect(await google.findInstance(account, "primary", "abc", original)).toBe("abc_20261102T140000Z");
    expect(await google.findInstance(account, "primary", "abc", { startUtc: new Date("2026-12-24T23:00:00Z"), isAllDay: true, timeZone: "Africa/Lagos" })).toBe("abc_20261225");
  });
});

describe("Outlook calendar", () => {
  it("fills occurrences from their series and reads UTC times", async () => {
    serve(
      json({
        value: [
          { id: "m", type: "seriesMaster", subject: "Weekly", start: { dateTime: "2026-11-02T14:00:00.0000000" }, end: { dateTime: "2026-11-02T15:00:00.0000000" } },
          { id: "o", type: "occurrence", seriesMasterId: "m", start: { dateTime: "2026-11-09T14:00:00.0000000" }, end: { dateTime: "2026-11-09T15:00:00.0000000" } },
          { id: "x", "@removed": { reason: "deleted" } },
        ],
        "@odata.deltaLink": "https://graph.microsoft.com/v1.0/delta?token=1",
      }),
    );
    const pull = await outlook.pull(account, "cal", null, window);
    expect(pull.changed).toHaveLength(1);
    expect(pull.changed[0]).toMatchObject({ providerEventId: "o", title: "Weekly", seriesId: "m", startUtc: new Date("2026-11-09T14:00:00Z") });
    expect(pull).toMatchObject({ deletedIds: ["x"], nextCursor: "https://graph.microsoft.com/v1.0/delta?token=1", full: true });
  });

  it("never follows a paging link to another host", async () => {
    serve(json({ value: [], "@odata.nextLink": "https://graph.microsoft.com.evil.example/steal" }));
    await expect(outlook.pull(account, "cal", null, window)).rejects.toMatchObject({ code: "rejected" });
    expect(calls).toHaveLength(1);
  });

  it("writes a series in its own zone so it keeps its local time over the clock change", async () => {
    serve(json({ id: "new", "@odata.etag": "W/1", onlineMeeting: { joinUrl: "https://teams.microsoft.com/l/1" } }));
    const result = await outlook.createEvent(account, "cal", { ...draft, createVideo: true, recurrence: { freq: "weekly", interval: 1, byDay: ["MO"], until: "2026-12-14" } }, "local-1");
    expect(result).toEqual({ providerEventId: "new", etag: "W/1", videoUrl: "https://teams.microsoft.com/l/1" });
    expect(calls[0]!.body).toMatchObject({
      transactionId: "local-1",
      isOnlineMeeting: true,
      start: { dateTime: "2026-11-02T09:00:00", timeZone: "America/New_York" },
      recurrence: { pattern: { type: "weekly", daysOfWeek: ["monday"] }, range: { type: "endDate", startDate: "2026-11-02", endDate: "2026-12-14" } },
    });
  });

  it("leaves repeats it can't express to the provider", () => {
    const range = { type: "noEnd" };
    expect(fromGraphRecurrence({ pattern: { type: "relativeMonthly", interval: 1 }, range })).toBeUndefined();
    expect(fromGraphRecurrence({ pattern: { type: "weekly", interval: 2, daysOfWeek: ["tuesday"] }, range })).toMatchObject({ freq: "weekly", interval: 2, byDay: ["TU"] });
    expect(fromGraphRecurrence(null)).toBeNull();
  });
});
