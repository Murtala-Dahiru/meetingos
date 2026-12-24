import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bookSlot, getBookingSlots, getGuestIcs, getPublicBookingProfile } from "@/lib/server/booking/service";
import { planFromRequest } from "@/lib/server/calendar/assistant";
import { cancelEvent, createEvent, deleteEvent, moveEvent, setRsvp, updateEvent } from "@/lib/server/calendar/operations";
import { getEventDetail, getRangeOccurrences, getSharedBusyIntervals, searchEvents } from "@/lib/server/calendar/queries";
import { deliverDueReminders } from "@/lib/server/calendar/reminders";
import { suggestTimes } from "@/lib/server/calendar/suggest";
import { linkToken, verifyLinkToken } from "@/lib/server/calendar/tokens";
import { prisma } from "@/lib/server/db";
import { at, guest, makeBookable, makePerson, slotAt } from "./calendar-fixtures";

/** Who can see and change what, and what suggestions are based on. */

type Person = Awaited<ReturnType<typeof makePerson>>;
let owner: Person;
let colleague: Person;
let outsider: Person;
const SECRET = "Acquisition of Zenith";

beforeAll(async () => {
  const organization = await prisma.organization.create({ data: { name: "Shared Org" } });
  [owner, colleague, outsider] = await Promise.all([
    makePerson("Owner", { organizationId: organization.id }),
    makePerson("Colleague", { organizationId: organization.id }),
    makePerson("Outsider"),
  ]);
  await makeBookable(owner.id);
});
afterAll(() => prisma.$disconnect());

const make = async (userId: string, input: Record<string, unknown>) => {
  const result = await createEvent(userId, { timeZone: "UTC", ...input });
  if (!result.ok) throw new Error(result.message);
  return result.data.eventId;
};

describe("privacy", () => {
  it("shows an event to nobody but its owner, not even to a member of the same organization", async () => {
    const id = await make(owner.id, { title: SECRET, startUtc: at(3, 9).toISOString(), endUtc: at(3, 10).toISOString() });
    for (const other of [colleague, outsider]) {
      expect(await getEventDetail(other.id, id)).toBeNull();
      expect(await getRangeOccurrences(other.id, at(2, 0), at(5, 0))).toHaveLength(0);
      expect(await searchEvents(other.id, "Zenith")).toHaveLength(0);
      expect((await updateEvent(other.id, id, null, "all", { title: "Mine" })).ok).toBe(false);
      expect((await moveEvent(other.id, id, null, at(4, 9).toISOString(), at(4, 10).toISOString())).ok).toBe(false);
      expect((await cancelEvent(other.id, id, null, "all")).ok).toBe(false);
      expect((await deleteEvent(other.id, id, null, "all")).ok).toBe(false);
      expect((await setRsvp(other.id, id, "accepted")).ok).toBe(false);
    }
    expect((await searchEvents(owner.id, "Zenith")).map((event) => event.id)).toEqual([id]);
  });

  it("shares busy times only when switched on, only inside the organization, and never details", async () => {
    const range = [at(2, 0), at(5, 0)] as const;
    expect(await getSharedBusyIntervals(colleague.id, [owner.id], ...range)).toEqual([]);
    await prisma.schedulingPreference.update({ where: { userId: owner.id }, data: { shareFreeBusy: true } });
    const shared = await getSharedBusyIntervals(colleague.id, [owner.id], ...range);
    expect(shared[0]?.intervals).toHaveLength(1);
    expect(JSON.stringify(shared)).not.toContain("Zenith");
    expect(await getSharedBusyIntervals(outsider.id, [owner.id], ...range)).toEqual([]);
  });

  it("gives a guest the meeting but not the owner's settings, and lets them only reply", async () => {
    const id = await make(owner.id, {
      title: "Planning",
      startUtc: at(6, 9).toISOString(),
      endUtc: at(6, 10).toISOString(),
      participants: [{ emailAddress: colleague.email }],
    });
    const seen = await getEventDetail(colleague.id, id, null, colleague.email);
    expect(seen).toMatchObject({ access: "guest", canEdit: false });
    expect((await updateEvent(colleague.id, id, null, "all", { title: "Hijacked" })).ok).toBe(false);
    expect((await setRsvp(colleague.id, id, "accepted")).ok).toBe(true);
    // A draft is not an invitation yet.
    const draftId = await make(owner.id, {
      title: "Not sent",
      status: "tentative",
      startUtc: at(6, 12).toISOString(),
      endUtc: at(6, 13).toISOString(),
      participants: [{ emailAddress: colleague.email }],
    });
    expect(await getEventDetail(colleague.id, draftId, null, colleague.email)).toBeNull();
  });

  it("keeps the public page and a guest's calendar file free of private data", async () => {
    const profile = await getPublicBookingProfile(owner.slug);
    const slots = await getBookingSlots(owner.slug, "call", 10);
    const publicText = JSON.stringify([profile, slots]);
    expect(publicText).not.toContain(owner.email);
    expect(publicText).not.toContain("Zenith");
    expect(publicText).not.toContain("Personal Workspace");

    const booked = await bookSlot(owner.slug, { ...guest("Visitor"), ...slotAt(at(7, 9)) });
    if (!booked.ok) throw new Error(booked.message);
    const { eventId } = await prisma.booking.findUniqueOrThrow({ where: { id: booked.data.bookingId } });
    expect((await updateEvent(owner.id, eventId, null, "all", { description: "Internal: discount limit 20%" })).ok).toBe(true);
    const ics = await getGuestIcs(eventId);
    expect(ics).toContain("BEGIN:VEVENT");
    expect(ics).not.toMatch(/discount/i);
    // Each signed link opens one thing only.
    const token = linkToken("booking-ics", eventId);
    expect(verifyLinkToken("booking-ics", eventId, token)).toBe(true);
    expect(verifyLinkToken("ics", eventId, token)).toBe(false);
    expect(verifyLinkToken("rsvp", eventId, token)).toBe(false);
  });
});

describe("reminders", () => {
  it("arrive once even when several tabs ask together, and not for a cancelled meeting", async () => {
    const start = new Date(Date.now() + 10 * 60_000);
    const input = { startUtc: start.toISOString(), endUtc: new Date(start.getTime() + 1_800_000).toISOString(), reminders: [{ kind: "minutes-before", minutesBefore: 20 }] };
    await prisma.schedulingPreference.update({ where: { userId: outsider.id }, data: { quietHoursEnabled: false } });
    await make(outsider.id, { title: "Soon", ...input });
    const cancelled = await make(outsider.id, { title: "Never", ...input });
    expect((await cancelEvent(outsider.id, cancelled, null, "all")).ok).toBe(true);
    const counts = await Promise.all([1, 2, 3].map(() => deliverDueReminders(outsider.id)));
    expect(counts.reduce((sum, count) => sum + count, 0)).toBe(1);
    const sent = await prisma.notification.findMany({ where: { userId: outsider.id } });
    expect(sent.map((item) => item.title)).toEqual([expect.stringMatching(/^Soon starts in/)]);
  });
});

describe("suggestions", () => {
  it("offer only open times and say whose calendars were not read", async () => {
    const day = at(9, 0).toISOString().slice(0, 10);
    await make(owner.id, { title: "Morning", startUtc: at(9, 8).toISOString(), endUtc: at(9, 12).toISOString() });
    const result = await suggestTimes(owner.id, {
      durationMinutes: 60,
      fromDay: day,
      toDay: day,
      participants: [{ emailAddress: outsider.email }],
      limit: 10,
    });
    expect(result.slots.length).toBeGreaterThan(0);
    for (const slot of result.slots) {
      expect(slot.startUtc < at(9, 12).toISOString() && slot.endUtc > at(9, 8).toISOString()).toBe(false);
      expect(slot.people).toEqual([expect.objectContaining({ state: "unknown" })]);
    }
    expect(result.coverage).not.toBe("all");
  });

  it("asks about what a request leaves open and saves nothing", async () => {
    await prisma.contact.createMany({
      data: ["sam.a@guest.test", "sam.b@guest.test"].map((emailAddress, index) => ({ userId: owner.id, emailAddress, name: `Sam ${"AB"[index]}` })),
    });
    const before = await prisma.calendarEvent.count({ where: { ownerUserId: owner.id } });
    const plan = await planFromRequest(owner.id, "45 minutes with Sam and Zebedee tomorrow afternoon");
    expect(plan.durationMinutes).toBe(45);
    expect(plan.people).toEqual([]);
    expect(plan.unresolved.map((item) => item.question)).toEqual([expect.stringContaining("Which Sam"), expect.stringContaining("Zebedee isn't in your contacts")]);
    expect(plan.suggestions.slots.every((slot) => new Date(slot.startUtc).getUTCHours() >= 12)).toBe(true);
    expect(await prisma.calendarEvent.count({ where: { ownerUserId: owner.id } })).toBe(before);
  });
});
