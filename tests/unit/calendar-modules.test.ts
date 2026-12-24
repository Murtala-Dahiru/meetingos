import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createEvent, updateEvent, deleteEvent } from "@/lib/server/calendar/operations";
import { getRangeOccurrences } from "@/lib/server/calendar/queries";
import { prisma } from "@/lib/server/db";
import { loadHome } from "@/lib/server/home";
import { getPeopleOverview } from "@/lib/server/people/directory";
import { addDaysInZone, startOfDayInZone } from "@/lib/calendar/tz";
import { at, makePerson } from "./calendar-fixtures";

/** Settings rules, scopes of a series, and what Home and People read. */

const session = vi.hoisted(() => ({ user: null as { id: string; email: string; name: string } | null }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session.user, getSessionClaims: async () => (session.user ? { sub: session.user.id } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const settings = await import("@/app/(app)/settings/scheduling/actions");

type Person = Awaited<ReturnType<typeof makePerson>>;
let owner: Person;
let other: Person;
beforeAll(async () => {
  [owner, other] = await Promise.all([makePerson("Module Owner"), makePerson("Module Other")]);
});
afterAll(() => prisma.$disconnect());

const as = (person: Person | null) => void (session.user = person ? { id: person.id, email: person.email, name: "Test" } : null);
const make = async (input: Record<string, unknown>) => {
  const result = await createEvent(owner.id, { timeZone: "UTC", ...input });
  if (!result.ok) throw new Error(result.message);
  return result.data.eventId;
};

describe("scheduling settings", () => {
  const hours = (name: string, extra: object = {}) => ({ name, rules: [{ weekday: 1, startMinute: 540, endMinute: 1020 }], ...extra });

  it("keeps exactly one default and refuses hours that overlap", async () => {
    as(owner);
    expect((await settings.saveAvailabilityProfileAction(null, hours("First"))).ok).toBe(true);
    expect((await settings.saveAvailabilityProfileAction(null, hours("Second", { isDefault: true }))).ok).toBe(true);
    const profiles = await prisma.availabilityProfile.findMany({ where: { userId: owner.id } });
    expect(profiles.filter((profile) => profile.isDefault).map((profile) => profile.name)).toEqual(["Second"]);
    const overlapping = { rules: [{ weekday: 2, startMinute: 540, endMinute: 720 }, { weekday: 2, startMinute: 700, endMinute: 800 }] };
    expect((await settings.saveAvailabilityProfileAction(null, hours("Bad", overlapping))).ok).toBe(false);
    // An end before the start runs past midnight, into the next day's hours.
    const night = { weekday: 2, startMinute: 1320, endMinute: 120 };
    expect((await settings.saveAvailabilityProfileAction(null, hours("Night", { rules: [night] }))).ok).toBe(true);
    const clash = { rules: [night, { weekday: 3, startMinute: 60, endMinute: 180 }] };
    expect((await settings.saveAvailabilityProfileAction(null, hours("Night clash", clash))).ok).toBe(false);
  });

  it("changes nothing of another person, and nothing without a session", async () => {
    const profile = await prisma.availabilityProfile.findFirstOrThrow({ where: { userId: owner.id, name: "First" } });
    const type = await prisma.meetingType.create({ data: { userId: owner.id, slug: "chat", name: "Chat", durationMinutes: 30 } });
    const off = await prisma.availabilityException.create({ data: { userId: owner.id, kind: "time-off", startUtc: at(3, 0), endUtc: at(4, 0) } });
    for (const person of [other, null]) {
      as(person);
      expect((await settings.saveAvailabilityProfileAction(profile.id, hours("Taken over"))).ok).toBe(false);
      await settings.deleteAvailabilityProfileAction(profile.id);
      await settings.deleteMeetingTypeAction(type.id);
      await settings.deleteExceptionAction(off.id);
    }
    expect(await prisma.availabilityProfile.findUnique({ where: { id: profile.id } })).toMatchObject({ name: "First" });
    expect(await prisma.meetingType.count({ where: { id: type.id } })).toBe(1);
    expect(await prisma.availabilityException.count({ where: { id: off.id } })).toBe(1);

    // Another person's hours or calendar can't be attached to one's own things.
    as(other);
    const borrowed = await settings.saveMeetingTypeAction(null, { name: "Mine", slug: "mine", durationMinutes: 30, availabilityProfileId: profile.id });
    expect(borrowed.ok).toBe(false);
  });

  it("gives an address to one person only", async () => {
    const page = { bookingTitle: "", bookingHeading: "Hi", bookingBio: "", bookingAvatarUrl: "", showOrganization: false };
    as(owner);
    expect((await settings.saveBookingPageAction({ ...page, bookingSlug: `mine-${owner.id.slice(0, 6).toLowerCase()}` })).ok).toBe(true);
    as(other);
    expect((await settings.saveBookingPageAction({ ...page, bookingSlug: `mine-${owner.id.slice(0, 6).toLowerCase()}` })).ok).toBe(false);
    expect((await settings.saveBookingPageAction({ ...page, bookingSlug: "manage" })).ok).toBe(false);
    expect((await settings.saveBookingPageAction({ ...page, bookingSlug: "ok-then", bookingAvatarUrl: "javascript:alert(1)" })).ok).toBe(false);
  });
});

describe("changing a series", () => {
  const DAY = 86_400_000;
  const list = async (from: Date, days: number) =>
    (await getRangeOccurrences(owner.id, from, new Date(from.getTime() + days * DAY))).map((view) => [view.title, view.startUtc]);

  it("changes one date, this and following, or all, and keeps local time over a clock change", async () => {
    // Europe/London moves from +0 to +1 on 28 March 2027.
    const start = new Date("2027-03-25T09:00:00Z");
    const id = await make({
      title: "Daily",
      timeZone: "Europe/London",
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + 1_800_000).toISOString(),
      recurrence: { freq: "daily", interval: 1, count: 6 },
    });
    const day = (n: number, hour: number) => new Date(Date.UTC(2027, 2, 25 + n, hour)).toISOString();
    expect(await list(start, 10)).toEqual([0, 1, 2, 3, 4, 5].map((n) => ["Daily", day(n, n < 3 ? 9 : 8)]));

    expect((await updateEvent(owner.id, id, day(1, 9), "single", { title: "Special" })).ok).toBe(true);
    const later = await updateEvent(owner.id, id, day(4, 8), "series", { title: "Later" });
    expect(later.ok).toBe(true);
    expect((await list(start, 10)).map(([title]) => title)).toEqual(["Daily", "Special", "Daily", "Daily", "Later", "Later"]);

    expect((await deleteEvent(owner.id, id, day(2, 9), "single")).ok).toBe(true);
    expect((await updateEvent(owner.id, id, null, "all", { location: "Room 1" })).ok).toBe(true);
    const views = await getRangeOccurrences(owner.id, start, new Date(start.getTime() + 10 * DAY));
    expect(views.map((view) => [view.title, view.location])).toEqual([
      ["Daily", "Room 1"],
      ["Special", "Room 1"],
      ["Daily", "Room 1"],
      ["Later", ""],
      ["Later", ""],
    ]);
    expect((await deleteEvent(owner.id, id, null, "all")).ok).toBe(true);
    expect((await list(start, 10)).map(([title]) => title)).toEqual(["Later", "Later"]);
  });
});

describe("other modules", () => {
  it("Home counts today only and names the meeting that comes next", async () => {
    const now = new Date();
    const today = startOfDayInZone(now, "UTC");
    const yesterday = addDaysInZone(today, -1, "UTC");
    const span = (start: Date, minutes: number) => ({ startUtc: start.toISOString(), endUtc: new Date(start.getTime() + minutes * 60_000).toISOString() });
    await make({ title: "Yesterday evening", ...span(new Date(yesterday.getTime() + 20 * 3_600_000), 60) });
    await make({ title: "All day", isAllDay: true, ...span(today, 1440) });
    // Runs from a minute ago, so it is today's at any hour but just after midnight.
    await make({ title: "Now", ...span(new Date(Math.max(today.getTime(), now.getTime() - 60_000)), 30) });
    await make({ title: "Later with a workspace", ...span(new Date(now.getTime() + 3 * 86_400_000), 30), participants: [{ emailAddress: "ada@guest.test" }] });

    const home = await loadHome({ id: owner.id, email: owner.email, name: "Test", organization: { id: "none", name: "Personal", personal: true }, role: "owner" }).parts.day;
    if (!home.ok) throw new Error("The day didn't load");
    expect(home.data.events.map((item) => item.title).sort()).toEqual(["All day", "Now"]);
    expect(home.data.next?.title).toBe("Now");
    expect(home.data.upcoming.map((item) => item.title)).toContain("Later with a workspace");
  });

  it("People finds meetings by any address of a contact, repeating ones included", async () => {
    await prisma.contact.create({
      data: {
        userId: owner.id,
        name: "Bea",
        emailAddress: "bea@guest.test",
        identities: { create: { userId: owner.id, kind: "email", value: "bea@home.test" } },
      },
    });
    const start = at(1, 10);
    await make({
      title: "Weekly with Bea",
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + 1_800_000).toISOString(),
      participants: [{ emailAddress: "bea@home.test" }],
      recurrence: { freq: "weekly", interval: 1, count: 3 },
    });
    // The second address belongs to Bea: no new contact appears for it.
    expect(await prisma.contact.count({ where: { userId: owner.id, name: { equals: "bea", mode: "insensitive" } } })).toBe(1);
    expect(await prisma.eventParticipant.findFirst({ where: { emailAddress: "bea@home.test" } })).toMatchObject({ name: "Bea" });
    const overview = await getPeopleOverview({ ...owner, name: "Owner" });
    const withBea = overview.upcoming.filter((item) => item.title === "Weekly with Bea");
    expect(withBea.map((item) => item.people[0]?.name)).toEqual(["Bea", "Bea", "Bea"]);
    expect(new Set(withBea.map((item) => item.key)).size).toBe(3);
    // The same address at another person's calendar stays theirs.
    expect((await getPeopleOverview({ ...other, name: "Other" })).upcoming).toEqual([]);
  });
});
