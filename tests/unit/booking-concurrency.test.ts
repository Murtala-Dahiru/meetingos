import { afterAll, describe, expect, it } from "vitest";
import { bookSlot, cancelBooking, getBookingByToken, getBookingSlots, rescheduleBooking } from "@/lib/server/booking/service";
import { createEvent } from "@/lib/server/calendar/operations";
import { prisma } from "@/lib/server/db";
import { at, guest, makeBookable, makePerson, slotAt } from "./calendar-fixtures";

/** Races and rule changes: what a guest saw is never enough to get a time. */

afterAll(() => prisma.$disconnect());

const activeEvents = (ownerUserId: string) =>
  prisma.calendarEvent.findMany({ where: { ownerUserId, deletedAt: null, status: "confirmed" }, select: { startUtc: true, endUtc: true }, orderBy: { startUtc: "asc" } });

describe.concurrent("bookings under contention", () => {
  it("lets one of three overlapping requests through, also at different start times", async () => {
    const host = await makePerson("Race Host");
    await makeBookable(host.id);
    const day = 3;
    const results = await Promise.all([
      bookSlot(host.slug, { ...guest("One"), ...slotAt(at(day, 10)) }),
      bookSlot(host.slug, { ...guest("Two"), ...slotAt(at(day, 10, 15)) }),
      bookSlot(host.slug, { ...guest("Three"), ...slotAt(at(day, 10, 30)) }),
    ]);
    expect(results.filter((item) => item.ok)).toHaveLength(1);
    expect(results.flatMap((item) => (item.ok ? [] : [item.code]))).toEqual(["conflict", "conflict"]);
    expect(await activeEvents(host.id)).toHaveLength(1);
  });

  it("keeps the daily limit when two guests take its last place together", async () => {
    const host = await makePerson("Limit Host");
    await makeBookable(host.id, { dailyBookingLimit: 1 });
    const results = await Promise.all([
      bookSlot(host.slug, { ...guest("Early"), ...slotAt(at(3, 9)) }),
      bookSlot(host.slug, { ...guest("Late"), ...slotAt(at(3, 15)) }),
    ]);
    expect(results.filter((item) => item.ok)).toHaveLength(1);
  });

  it("gives a time to either the guest who moves there or the one who books it", async () => {
    const host = await makePerson("Move Host");
    await makeBookable(host.id);
    const first = await bookSlot(host.slug, { ...guest("Mover"), ...slotAt(at(4, 9)) });
    if (!first.ok) throw new Error(first.message);
    const target = slotAt(at(4, 13));
    const [moved, booked] = await Promise.all([
      rescheduleBooking(first.data.manageToken, target.slotStartUtc, target.slotEndUtc),
      bookSlot(host.slug, { ...guest("Booker"), ...target }),
    ]);
    expect([moved.ok, booked.ok].filter(Boolean)).toHaveLength(1);
    const events = await activeEvents(host.id);
    expect(events.filter((event) => event.startUtc.toISOString() === target.slotStartUtc)).toHaveLength(1);
    // Whoever lost keeps what they had.
    expect((await getBookingByToken(first.data.manageToken))?.booking.eventStartUtc).toEqual(moved.ok ? at(4, 13) : at(4, 9));
  });

  it("ends in one state when a guest cancels and moves at the same time", async () => {
    const host = await makePerson("Undecided Host");
    await makeBookable(host.id);
    const made = await bookSlot(host.slug, { ...guest("Undecided"), ...slotAt(at(5, 9)) });
    if (!made.ok) throw new Error(made.message);
    const target = slotAt(at(5, 12));
    const [cancelled, moved] = await Promise.all([
      cancelBooking(made.data.manageToken),
      rescheduleBooking(made.data.manageToken, target.slotStartUtc, target.slotEndUtc),
    ]);
    expect([cancelled.ok, moved.ok].filter(Boolean)).toHaveLength(1);
    expect(await activeEvents(host.id)).toHaveLength(moved.ok ? 1 : 0);
    const rows = await prisma.booking.findMany({ where: { organizerUserId: host.id, status: "confirmed" } });
    expect(rows).toHaveLength(moved.ok ? 1 : 0);
  });

  it("cancelling twice succeeds once, and frees the time for someone else", async () => {
    const host = await makePerson("Cancel Host");
    await makeBookable(host.id);
    const made = await bookSlot(host.slug, { ...guest("Gone"), ...slotAt(at(3, 11)) });
    if (!made.ok) throw new Error(made.message);
    const results = await Promise.all([cancelBooking(made.data.manageToken), cancelBooking(made.data.manageToken)]);
    expect(results.filter((item) => item.ok)).toHaveLength(1);
    expect((await bookSlot(host.slug, { ...guest("Next"), ...slotAt(at(3, 11)) })).ok).toBe(true);
  });

  it("judges by the rules and calendar of now, not of when the page was opened", async () => {
    const host = await makePerson("Changing Host");
    const { profile, type } = await makeBookable(host.id);
    const offered = await getBookingSlots(host.slug, "call", 10);
    const target = slotAt(at(3, 14));
    expect(offered.ok && offered.data.days.flatMap((day) => day.slots).some((slot) => slot.startUtc === target.slotStartUtc)).toBe(true);

    const event = await createEvent(host.id, { title: "Private: salary review", startUtc: target.slotStartUtc, endUtc: target.slotEndUtc, timeZone: "UTC" });
    expect(event.ok).toBe(true);
    const clash = await bookSlot(host.slug, { ...guest("Busy"), ...target });
    expect(clash).toMatchObject({ ok: false, code: "conflict" });
    expect(JSON.stringify(clash)).not.toMatch(/salary|private/i);

    await prisma.availabilityException.create({ data: { userId: host.id, kind: "time-off", title: "Surgery", startUtc: at(4, 0), endUtc: at(5, 0) } });
    const away = await bookSlot(host.slug, { ...guest("Away"), ...slotAt(at(4, 10)) });
    expect(away.ok).toBe(false);
    expect(JSON.stringify(away)).not.toMatch(/surgery/i);

    await prisma.availabilityRule.updateMany({ where: { profileId: profile.id }, data: { startMinute: 540, endMinute: 720 } });
    expect((await bookSlot(host.slug, { ...guest("Evening"), ...slotAt(at(5, 20)) })).ok).toBe(false);
    // Lengths, starts between steps and types that were switched off are refused.
    expect((await bookSlot(host.slug, { ...guest("Long"), ...slotAt(at(5, 9), 120) })).ok).toBe(false);
    expect((await bookSlot(host.slug, { ...guest("Odd"), ...slotAt(at(5, 9, 7)) })).ok).toBe(false);
    await prisma.meetingType.update({ where: { id: type.id }, data: { isActive: false } });
    expect((await bookSlot(host.slug, { ...guest("Off"), ...slotAt(at(5, 9)) })).ok).toBe(false);
  });
});
