/**
 * Calendar operations integration tests — CRUD validation, recurrence with
 * per-occurrence exceptions and series splits, reminders, cross-user
 * isolation, and the dev calendar provider sync pipeline, against a
 * throwaway database.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import {
  createEvent,
  updateEvent,
  moveEvent,
  cancelEvent,
  deleteEvent,
  duplicateEvent,
  setRsvp,
} from "@/lib/server/calendar/operations";
import { getRangeOccurrences, getEventDetail, searchEvents, getConflicts } from "@/lib/server/calendar/queries";
import { connectDevCalendarAccount } from "@/lib/server/calendar/connections";
import { syncCalendarAccount } from "@/lib/server/calendar/sync";

let userA: { id: string; email: string };
let userB: { id: string; email: string };
let orgA = "";

const HOUR = 3_600_000;

function iso(msFromEpoch: number): string {
  return new Date(Date.UTC(2027, 2, 8, 9, 0, 0) + msFromEpoch).toISOString();
}

beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: "Cal Org" } });
  orgA = org.id;
  userA = await prisma.user.create({
    data: {
      email: `cal-a-${Date.now()}@test.local`,
      name: "Calendar A",
      emailVerifiedAt: new Date(),
      memberships: { create: { organizationId: org.id, role: "owner" } },
    },
  });
  const userBCreated = await prisma.user.create({
    data: {
      email: `cal-b-${Date.now()}@test.local`,
      name: "Calendar B",
      emailVerifiedAt: new Date(),
      memberships: { create: { organizationId: org.id, role: "member" } },
    },
  });
  userB = { id: userBCreated.id, email: userBCreated.email };
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: orgA } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id] } } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("event CRUD", () => {
  it("creates a valid event with participants and reminders", async () => {
    const result = await createEvent(userA.id, {
      title: "Client review",
      description: "Quarterly",
      startUtc: iso(0),
      endUtc: iso(HOUR),
      timeZone: "America/New_York",
      participants: [
        { emailAddress: "guest@example.com", name: "Guest One", role: "required" },
        { emailAddress: "guest2@example.com", role: "optional" },
      ],
      reminders: [{ kind: "minutes-before", minutesBefore: 30 }],
      agenda: ["Intro", "Numbers"],
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.eventId).toBeTruthy();

    const detail = await getEventDetail(userA.id, result.data.eventId);
    expect(detail?.title).toBe("Client review");
    expect(detail?.participants.length).toBe(3); // two guests + organizer
    expect(detail?.reminders.length).toBe(1);
    expect(detail?.meetingRecordId).toBeTruthy();
  });

  it("rejects invalid input (end before start, bad zone, missing title)", async () => {
    const bad1 = await createEvent(userA.id, {
      title: "Bad",
      startUtc: iso(HOUR),
      endUtc: iso(0),
      timeZone: "UTC",
    });
    expect(bad1.ok).toBe(false);
    if (!bad1.ok) expect(bad1.code).toBe("invalid");

    const bad2 = await createEvent(userA.id, {
      title: "Bad",
      startUtc: iso(0),
      endUtc: iso(HOUR),
      timeZone: "Mars/Olympus",
    });
    expect(bad2.ok).toBe(false);

    const bad3 = await createEvent(userA.id, { title: "", startUtc: iso(0), endUtc: iso(HOUR), timeZone: "UTC" });
    expect(bad3.ok).toBe(false);
  });

  it("prevents cross-user access (authorization)", async () => {
    const created = await createEvent(userA.id, { title: "Private A", startUtc: iso(0), endUtc: iso(HOUR), timeZone: "UTC" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    expect(await getEventDetail(userB.id, created.data.eventId)).toBeNull();
    const foreign = await updateEvent(userB.id, created.data.eventId, null, "all", { title: "Hijack" });
    expect(foreign.ok).toBe(false);
    const foreignDelete = await deleteEvent(userB.id, created.data.eventId, null, "all");
    expect(foreignDelete.ok).toBe(false);
    expect((await searchEvents(userB.id, "Private A")).length).toBe(0);
  });

  it("warns on conflicts without blocking", async () => {
    const created = await createEvent(userA.id, { title: "Overlap", startUtc: iso(0), endUtc: iso(HOUR), timeZone: "UTC" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    // Overlaps both earlier events in that window ("Client review" and "Private A").
    expect(created.data.warnings.length).toBe(2);

    const conflicts = await getConflicts(userA.id, new Date(iso(-HOUR)), new Date(iso(3 * HOUR)));
    expect(conflicts.length).toBeGreaterThanOrEqual(1);
  });

  it("moves, duplicates, and cancels", async () => {
    const created = await createEvent(userA.id, { title: "Movable", startUtc: iso(3 * HOUR), endUtc: iso(4 * HOUR), timeZone: "UTC" });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const eventId = created.data.eventId;

    const moved = await moveEvent(userA.id, eventId, null, iso(5 * HOUR), iso(6 * HOUR));
    expect(moved.ok).toBe(true);

    const dup = await duplicateEvent(userA.id, eventId);
    expect(dup.ok).toBe(true);

    const cancelled = await cancelEvent(userA.id, eventId, null, "all");
    expect(cancelled.ok).toBe(true);
    const detail = await getEventDetail(userA.id, eventId);
    expect(detail?.status).toBe("cancelled");
  });

  it("RSVP requires being a participant", async () => {
    const created = await createEvent(userA.id, {
      title: "RSVP target",
      startUtc: iso(8 * HOUR),
      endUtc: iso(9 * HOUR),
      timeZone: "UTC",
      participants: [{ emailAddress: userB.email, name: "Calendar B" }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const asParticipant = await setRsvp(userB.id, created.data.eventId, "accepted");
    expect(asParticipant.ok).toBe(true);
    const detail = await getEventDetail(userA.id, created.data.eventId);
    expect(detail?.participants.find((p) => p.emailAddress === userB.email)?.rsvp).toBe("accepted");

    // userB cannot RSVP to an event they're not in.
    const other = await createEvent(userB.id, { title: "Not invited", startUtc: iso(8 * HOUR), endUtc: iso(9 * HOUR), timeZone: "UTC" });
    expect(other.ok).toBe(true);
    if (other.ok) {
      const denied = await setRsvp(userA.id, other.data.eventId, "accepted");
      expect(denied.ok).toBe(false);
    }
  });
});

describe("recurrence", () => {
  it("expands a series and cancels a single occurrence", async () => {
    const created = await createEvent(userA.id, {
      title: "Weekly sync",
      startUtc: iso(24 * HOUR), // Tue Mar 9
      endUtc: iso(24 * HOUR + HOUR),
      timeZone: "UTC",
      recurrence: { freq: "weekly", interval: 1 },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const eventId = created.data.eventId;

    const range = await getRangeOccurrences(userA.id, new Date(iso(0)), new Date(iso(30 * 24 * HOUR)));
    const series = range.filter((view) => view.id === eventId);
    expect(series.length).toBeGreaterThanOrEqual(4); // ~4-5 Tuesdays in range

    // Cancel exactly the second occurrence.
    const second = series[1]!;
    const cancelResult = await cancelEvent(userA.id, eventId, second.occurrenceStartUtc, "single");
    expect(cancelResult.ok).toBe(true);

    const after = await getRangeOccurrences(userA.id, new Date(iso(0)), new Date(iso(30 * 24 * HOUR)));
    const remaining = after.filter((view) => view.id === eventId);
    expect(remaining.length).toBe(series.length - 1);
    expect(remaining.some((view) => view.occurrenceStartUtc === second.occurrenceStartUtc)).toBe(false);
    expect(after.some((view) => view.occurrenceStartUtc === series[0]!.occurrenceStartUtc)).toBe(true);
  });

  it("edits one occurrence without touching the series", async () => {
    const created = await createEvent(userA.id, {
      title: "Daily standup",
      startUtc: iso(48 * HOUR),
      endUtc: iso(48 * HOUR + HOUR),
      timeZone: "UTC",
      recurrence: { freq: "daily", interval: 1, count: 5 },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const eventId = created.data.eventId;

    const range = await getRangeOccurrences(userA.id, new Date(iso(0)), new Date(iso(10 * 24 * HOUR)));
    const third = range.filter((view) => view.id === eventId)[2]!;

    const edited = await updateEvent(userA.id, eventId, third.occurrenceStartUtc, "single", {
      title: "Daily standup — special",
    });
    expect(edited.ok).toBe(true);

    const after = await getRangeOccurrences(userA.id, new Date(iso(0)), new Date(iso(10 * 24 * HOUR)));
    const series = after.filter((view) => view.id === eventId);
    expect(series.find((view) => view.occurrenceStartUtc === third.occurrenceStartUtc)?.title).toContain("special");
    expect(series.filter((view) => view.title === "Daily standup").length).toBe(4);
  });

  it("splits a series with 'this and future'", async () => {
    const created = await createEvent(userA.id, {
      title: "Split me",
      startUtc: iso(24 * HOUR),
      endUtc: iso(24 * HOUR + HOUR),
      timeZone: "UTC",
      recurrence: { freq: "daily", interval: 1 },
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    const eventId = created.data.eventId;

    const range = await getRangeOccurrences(userA.id, new Date(iso(0)), new Date(iso(7 * 24 * HOUR)));
    const occurrence = range.filter((view) => view.id === eventId)[2]!;

    const split = await updateEvent(userA.id, eventId, occurrence.occurrenceStartUtc, "series", {
      title: "Split me — part 2",
    });
    expect(split.ok).toBe(true);

    const after = await getRangeOccurrences(userA.id, new Date(iso(0)), new Date(iso(7 * 24 * HOUR)));
    // Original series keeps occurrences before the split; the continuation
    // carries the rest with the new title.
    expect(after.some((view) => view.title === "Split me — part 2")).toBe(true);
    const originals = after.filter((view) => view.title === "Split me");
    expect(originals.length).toBe(2);
  });
});

describe("dev calendar provider sync", () => {
  it("connects, syncs labeled sample events, and re-syncs idempotently", async () => {
    const connect = await connectDevCalendarAccount(userA.id);
    expect(connect.ok).toBe(true);
    if (!connect.ok) return;
    expect(connect.synced).toBeGreaterThan(0);

    // The synced events carry provider labels and participants with RSVP.
    const range = await getRangeOccurrences(userA.id, new Date(), new Date(Date.now() + 60 * 86_400_000));
    const devEvents = range.filter((view) => view.isDevelopment && view.provider === "dev");
    expect(devEvents.length).toBeGreaterThanOrEqual(4);
    expect(devEvents.every((view) => view.title.startsWith("Dev Calendar"))).toBe(true);

    const oneOnOne = devEvents.find((view) => view.title.includes("1:1"));
    expect(oneOnOne?.participants[0]?.rsvpSource).toBe("provider");

    const account = await prisma.calendarAccount.findUnique({ where: { id: connect.accountId } });
    expect(account?.isDevelopment).toBe(true);

    // Re-sync: upserts, never duplicates.
    const before = range.filter((view) => view.provider === "dev").length;
    const resync = await syncCalendarAccount(userA.id, connect.accountId, "incremental");
    expect(resync.ok).toBe(true);
    const after = await getRangeOccurrences(userA.id, new Date(), new Date(Date.now() + 60 * 86_400_000));
    expect(after.filter((view) => view.provider === "dev").length).toBe(before);

    // Synced events are visible to the owner only.
    const bRange = await getRangeOccurrences(userB.id, new Date(), new Date(Date.now() + 60 * 86_400_000));
    expect(bRange.filter((view) => view.provider === "dev").length).toBe(0);
  });
});
