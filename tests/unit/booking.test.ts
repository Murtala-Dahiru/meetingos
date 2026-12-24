/**
 * Booking integration tests — availability computation through the public
 * profile, transactional conflict prevention (two guests racing for the
 * final slot produce exactly one booking), notice policies, reschedule
 * chains, cancellation, and public-endpoint data hygiene.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import {
  getPublicBookingProfile,
  getBookingSlots,
  bookSlot,
  rescheduleBooking,
  cancelBooking,
  getBookingByToken,
} from "@/lib/server/booking/service";
import { connectDevAccount } from "@/lib/server/inbox/accounts";

let organizer: { id: string; email: string };
let guestWatcher: { id: string };
let orgId = "";
let slug = "";
let accountExternalId = "";

beforeAll(async () => {
  const org = await prisma.organization.create({ data: { name: "Booking Org" } });
  orgId = org.id;
  organizer = await prisma.user.create({
    data: {
      email: `host-${Date.now()}@test.local`,
      name: "Host Person",
      memberships: { create: { organizationId: org.id, role: "owner" } },
    },
  });
  guestWatcher = await prisma.user.create({
    data: {
      email: `watcher-${Date.now()}@test.local`,
      name: "Watcher",
      memberships: { create: { organizationId: org.id, role: "member" } },
    },
  });

  const preference = await prisma.schedulingPreference.create({
    data: {
      userId: organizer.id,
      timeZone: "UTC",
      bookingSlug: `host-${Date.now()}`,
      bookingHeading: "Book time",
    },
  });
  slug = preference.bookingSlug;

  const profile = await prisma.availabilityProfile.create({
    data: {
      userId: organizer.id,
      name: "Client Calls",
      timeZone: "UTC",
      minimumNoticeHours: 1,
      maximumAdvanceDays: 14,
      dailyBookingLimit: 2,
      isDefault: true,
      rules: {
        create: [1, 2, 3, 4, 5].map((weekday) => ({
          weekday,
          startMinute: 9 * 60,
          endMinute: 17 * 60,
        })),
      },
    },
    include: { rules: true },
  });

  await prisma.meetingType.create({
    data: {
      userId: organizer.id,
      slug: "quick-call",
      name: "Quick Call",
      description: "A fast one",
      durationMinutes: 60,
      availabilityProfileId: profile.id,
      questionsJson: JSON.stringify([{ id: "q1", label: "What's the topic?", required: true, kind: "text" }]),
      cancelNoticeMinutes: 0,
      rescheduleNoticeMinutes: 0,
    },
  });

  // A connected mail account so confirmation emails flow through the real pipeline.
  const account = await connectDevAccount(organizer.id);
  expect(account.ok).toBe(true);
  if (account.ok) {
    const row = await prisma.connectedAccount.findFirst({ where: { userId: organizer.id, provider: "dev" } });
    accountExternalId = row?.externalAccountId ?? "";
  }
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: orgId } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: [organizer.id, guestWatcher.id] } } }).catch(() => undefined);
  if (accountExternalId) {
    await import("node:fs").then((fs) => fs.promises.rm(`.data/dev-mailbox/${accountExternalId}`, { recursive: true, force: true }).catch(() => undefined));
  }
  await prisma.$disconnect();
});

/** The next offered slot from the public grid. */
async function nextSlot() {
  const slots = await getBookingSlots(slug, "quick-call", 7);
  expect(slots.ok).toBe(true);
  if (!slots.ok) throw new Error(slots.message);
  const day = slots.data.days.find((entry) => entry.slots.length > 0);
  if (!day) throw new Error("No bookable days");
  return day.slots[0]!;
}

describe("public booking flow", () => {
  it("exposes the profile and slot grid without private data", async () => {
    const profile = await getPublicBookingProfile(slug);
    expect(profile?.name).toBe("Host Person");
    expect(profile?.meetingTypes.length).toBe(1);
    expect(profile?.meetingTypes[0]?.name).toBe("Quick Call");

    const slots = await getBookingSlots(slug, "quick-call", 7);
    expect(slots.ok).toBe(true);
    if (slots.ok) {
      expect(slots.data.organizerTimeZone).toBe("UTC");
      expect(slots.data.days.length).toBeGreaterThan(0);
      expect(slots.data.days.every((day) => day.slots.every((slot) => !("title" in slot)))).toBe(true);
    }
  });

  it("books a slot, enforces required questions, and confirms with a manage token", async () => {
    const slot = await nextSlot();

    // Missing required question answer.
    const missing = await bookSlot(slug, {
      meetingTypeSlug: "quick-call",
      slotStartUtc: slot.startUtc,
      slotEndUtc: slot.endUtc,
      guestName: "Guest One",
      guestEmail: "guest1@example.com",
      guestTimeZone: "UTC",
      answers: [],
    });
    expect(missing.ok).toBe(false);

    // Invalid email.
    const badEmail = await bookSlot(slug, {
      meetingTypeSlug: "quick-call",
      slotStartUtc: slot.startUtc,
      slotEndUtc: slot.endUtc,
      guestName: "Guest One",
      guestEmail: "not-an-email",
      guestTimeZone: "UTC",
      answers: [{ questionId: "q1", answer: "Pricing" }],
    });
    expect(badEmail.ok).toBe(false);

    const booked = await bookSlot(slug, {
      meetingTypeSlug: "quick-call",
      slotStartUtc: slot.startUtc,
      slotEndUtc: slot.endUtc,
      guestName: "Guest One",
      guestEmail: "guest1@example.com",
      guestTimeZone: "UTC",
      answers: [{ questionId: "q1", answer: "Pricing questions" }],
    });
    expect(booked.ok).toBe(true);
    if (!booked.ok) return;
    expect(booked.data.manageToken).toBeTruthy();
    // The sample mailbox reaches nobody, so the guest is never told "sent".
    expect(booked.data.guestEmailStatus).toBe("sample");

    // The manage token resolves the booking (hash-only storage).
    const byToken = await getBookingByToken(booked.data.manageToken);
    expect(byToken?.booking.guestEmail).toBe("guest1@example.com");
    expect(byToken?.booking.status).toBe("confirmed");

    // The booking created a busy event + meeting record for the organizer.
    const event = await prisma.calendarEvent.findUnique({ where: { id: byToken!.booking.eventId } });
    expect(event?.source).toBe("booking");
    expect(event?.ownerUserId).toBe(organizer.id);
  });

  it("prevents double booking the same slot by the same guest", async () => {
    const slot = await nextSlot();
    const input = {
      meetingTypeSlug: "quick-call",
      slotStartUtc: slot.startUtc,
      slotEndUtc: slot.endUtc,
      guestName: "Guest Repeat",
      guestEmail: "repeat@example.com",
      guestTimeZone: "UTC",
      answers: [{ questionId: "q1", answer: "Again" }],
    };
    const first = await bookSlot(slug, input);
    expect(first.ok).toBe(true);
    const second = await bookSlot(slug, input);
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.code).toBe("duplicate");
  });

  it("two guests racing for the same slot: exactly one wins", async () => {
    // Pick the first offered slot on a day with zero existing bookings, then
    // race two guests for it: the second sees the first's event as busy.
    const slots = await getBookingSlots(slug, "quick-call", 7);
    expect(slots.ok).toBe(true);
    if (!slots.ok) return;

    // Find a day with no confirmed bookings yet.
    const bookingDays = new Set(
      (
        await prisma.booking.findMany({
          where: { organizerUserId: organizer.id, status: "confirmed" },
          select: { eventStartUtc: true },
        })
      ).map((booking) => booking.eventStartUtc.toISOString().slice(0, 10)),
    );
    const cleanDay = slots.data.days.find((day) => !bookingDays.has(day.dayKey));
    expect(cleanDay).toBeTruthy();
    const raceSlot = cleanDay!.slots[Math.floor(cleanDay!.slots.length / 2)]!;

    const [race1, race2] = await Promise.all([
      bookSlot(slug, {
        meetingTypeSlug: "quick-call",
        slotStartUtc: raceSlot.startUtc,
        slotEndUtc: raceSlot.endUtc,
        guestName: "Racer One",
        guestEmail: "racer1@example.com",
        guestTimeZone: "UTC",
        answers: [{ questionId: "q1", answer: "Racing" }],
      }),
      bookSlot(slug, {
        meetingTypeSlug: "quick-call",
        slotStartUtc: raceSlot.startUtc,
        slotEndUtc: raceSlot.endUtc,
        guestName: "Racer Two",
        guestEmail: "racer2@example.com",
        guestTimeZone: "UTC",
        answers: [{ questionId: "q1", answer: "Racing" }],
      }),
    ]);

    const winners = [race1, race2].filter((result) => result.ok);
    const losers = [race1, race2].filter((result) => !result.ok);
    expect(winners.length).toBe(1);
    expect(losers.length).toBe(1);
    if (losers.length === 1 && !losers[0]!.ok) {
      expect(["conflict", "duplicate"]).toContain(losers[0]!.code);
    }

    // Exactly one event exists at that instant.
    const atInstant = await prisma.calendarEvent.findMany({
      where: {
        ownerUserId: organizer.id,
        deletedAt: null,
        startUtc: new Date(raceSlot.startUtc),
      },
    });
    expect(atInstant.length).toBe(1);
  });

  it("reschedules through a manage token and follows the chain", async () => {
    const slot = await nextSlot();
    const booked = await bookSlot(slug, {
      meetingTypeSlug: "quick-call",
      slotStartUtc: slot.startUtc,
      slotEndUtc: slot.endUtc,
      guestName: "Mover Guest",
      guestEmail: "mover@example.com",
      guestTimeZone: "UTC",
      answers: [{ questionId: "q1", answer: "Need to move" }],
    });
    expect(booked.ok).toBe(true);
    if (!booked.ok) return;

    // Pick a different slot at least an hour away.
    const slots = await getBookingSlots(slug, "quick-call", 7);
    if (!slots.ok) throw new Error("slots failed");
    const allSlots = slots.data.days.flatMap((day) => day.slots).filter((s) => s.startUtc !== slot.startUtc);
    const newSlot = allSlots.find((s) => new Date(s.startUtc).getTime() !== new Date(slot.startUtc).getTime())!;

    const moved = await rescheduleBooking(booked.data.manageToken, newSlot.startUtc, newSlot.endUtc);
    expect(moved.ok).toBe(true);

    // The original token follows the chain to the active booking.
    const chained = await getBookingByToken(booked.data.manageToken);
    expect(chained?.booking.status).toBe("confirmed");
    expect(chained?.booking.eventStartUtc.toISOString()).toBe(newSlot.startUtc);

    // The event moved on the organizer's calendar.
    const event = await prisma.calendarEvent.findUnique({ where: { id: chained!.booking.eventId } });
    expect(event?.startUtc.toISOString()).toBe(newSlot.startUtc);
  });

  it("cancels through a manage token and frees the slot", async () => {
    const slot = await nextSlot();
    const booked = await bookSlot(slug, {
      meetingTypeSlug: "quick-call",
      slotStartUtc: slot.startUtc,
      slotEndUtc: slot.endUtc,
      guestName: "Cancel Guest",
      guestEmail: "cancel@example.com",
      guestTimeZone: "UTC",
      answers: [{ questionId: "q1", answer: "Cancelling" }],
    });
    expect(booked.ok).toBe(true);
    if (!booked.ok) return;

    const cancelled = await cancelBooking(booked.data.manageToken);
    expect(cancelled.ok).toBe(true);

    const byToken = await getBookingByToken(booked.data.manageToken);
    expect(byToken?.booking.status).toBe("cancelled");

    // Invalid tokens are rejected outright.
    const bad = await getBookingByToken("not-a-real-token-value-1234567890abcdef");
    expect(bad).toBeNull();
    const badCancel = await cancelBooking("not-a-real-token-value-1234567890abcdef");
    expect(badCancel.ok).toBe(false);
  });

  it("availability profile drives the grid (working days only, UTC)", async () => {
    const slots = await getBookingSlots(slug, "quick-call", 10);
    expect(slots.ok).toBe(true);
    if (!slots.ok) return;
    for (const day of slots.data.days) {
      const weekday = new Date(`${day.dayKey}T12:00:00Z`).getUTCDay();
      expect([1, 2, 3, 4, 5]).toContain(weekday);
      for (const slot of day.slots) {
        const hour = new Date(slot.startUtc).getUTCHours();
        expect(hour).toBeGreaterThanOrEqual(9);
        expect(hour).toBeLessThan(17); // 60-min slots start by 16:00
      }
    }
  });
});
