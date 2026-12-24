import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/server/db";
import { at, guest, makeBookable, makePerson, slotAt } from "./calendar-fixtures";

type Mail = { to: string; subject: string; ics?: string; lines: (string | null)[] };
const outbox: Mail[] = [];
let outcome = "sent";
vi.mock("@/lib/server/calendar/mail", async (original) => ({
  ...(await original<object>()),
  sendCalendarMail: async (_user: string, mail: Mail) => {
    outbox.push(mail);
    return outcome;
  },
}));
let session: { id: string } | null = null;
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session, getSessionClaims: async () => (session ? { sub: session.id } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const service = await import("@/lib/server/booking/service");
const hostSide = await import("@/lib/server/booking/host");
const { getBookingPassport } = await import("@/lib/server/booking/passport");
const { planFromRequest } = await import("@/lib/server/calendar/assistant");
const actions = await import("@/app/(app)/calendar/scheduling/actions");
const settings = await import("@/app/(app)/settings/scheduling/actions");
const { sharedRateLimit } = await import("@/lib/server/shared-rate-limit");
const { bookSlot } = service;

let host: Awaited<ReturnType<typeof makePerson>>;
let typeId = "";
const setType = (data: object) => prisma.meetingType.update({ where: { id: typeId }, data });

beforeEach(async () => {
  outbox.length = 0;
  outcome = "sent";
  host = await makePerson("Hanna Host");
  typeId = (await makeBookable(host.id)).type.id;
  session = { id: host.id };
});

async function book(name: string, start: Date, extra: object = {}) {
  const result = await bookSlot(host.slug, { ...guest(name), ...slotAt(start), ...extra });
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: result.data.bookingId }, include: { event: true, messages: true } });
  return { confirmation: result.data, booking };
}
const current = (eventId: string) => prisma.booking.findFirstOrThrow({ where: { eventId, status: { not: "rescheduled" } }, orderBy: { createdAt: "desc" }, include: { messages: true, event: true } });

describe("booking links", () => {
  it("lists only public, open links; others need their address, and a code shows nothing more", async () => {
    await setType({ visibility: "unlisted", description: "Secret plan" });
    expect((await service.getPublicBookingProfile(host.slug))!.meetingTypes).toHaveLength(0);
    expect((await service.getPublicBookingProfile(host.slug, "call"))!.meetingTypes).toHaveLength(1);
    await setType({ visibility: "restricted" });
    const [type] = (await service.getPublicBookingProfile(host.slug, "call"))!.meetingTypes;
    expect(type).toMatchObject({ needsCode: true, description: "" });
  });

  it.each([
    ["paused", { isActive: false }],
    ["archived", { archivedAt: new Date() }],
    ["expired", { expiresAt: new Date(Date.now() - 1000) }],
  ])("a %s link offers and books nothing, with the words of a missing one", async (_name, data) => {
    const missing = await service.getBookingSlots(host.slug, "nothing");
    await setType(data);
    expect(await service.getBookingSlots(host.slug, "call")).toEqual(missing);
    expect(await bookSlot(host.slug, { ...guest("Gus"), ...slotAt(at(3, 9)) })).toMatchObject({ ok: false, code: "not-found" });
  });

  it("checks the access code on the server for times and for booking", async () => {
    session = { id: host.id };
    const saved = await settings.saveMeetingTypeAction(typeId, { name: "Call", slug: "call", durationMinutes: 60, visibility: "restricted", accessCode: "Harbour-7" });
    expect(saved.ok).toBe(true);
    expect((await prisma.meetingType.findUniqueOrThrow({ where: { id: typeId } })).accessCodeCipher).not.toContain("Harbour");
    expect(await service.getBookingSlots(host.slug, "call", 5)).toMatchObject({ ok: false, code: "code" });
    expect(await service.getBookingSlots(host.slug, "call", 5, { code: "harbour-8" })).toMatchObject({ ok: false, code: "code" });
    expect((await service.getBookingSlots(host.slug, "call", 5, { code: "harbour-7" })).ok).toBe(true);
    expect(await bookSlot(host.slug, { ...guest("Gus"), ...slotAt(at(3, 9)) })).toMatchObject({ ok: false, code: "code" });
    expect((await bookSlot(host.slug, { ...guest("Gus"), ...slotAt(at(3, 9)), code: "Harbour-7" })).ok).toBe(true);
    expect((await settings.saveMeetingTypeAction(typeId, { name: "Call", slug: "call", durationMinutes: 60, visibility: "restricted", accessCode: "123" })).ok).toBe(false);
  });

  it("applies the link's own notice and daily limit, and requests count", async () => {
    await setType({ dailyBookingLimit: 1, requiresApproval: true, minimumNoticeHours: 48 });
    const early = await service.getBookingSlots(host.slug, "call", 5);
    expect(early.ok && early.data.days.flatMap((day) => day.slots).every((slot) => Date.parse(slot.startUtc) >= Date.now() + 48 * 3_600_000 - 60_000)).toBe(true);
    await book("Gus", at(4, 9));
    expect(await bookSlot(host.slug, { ...guest("Mia"), ...slotAt(at(4, 14)) })).toMatchObject({ ok: false, code: "conflict" });
    expect((await bookSlot(host.slug, { ...guest("Mia"), ...slotAt(at(5, 14)) })).ok).toBe(true);
  });

  it("duplicates paused, and keeps links with history from being deleted", async () => {
    expect((await actions.duplicateLinkAction(typeId)).ok).toBe(true);
    expect(await prisma.meetingType.findFirstOrThrow({ where: { userId: host.id, slug: "call-copy" } })).toMatchObject({ isActive: false, durationMinutes: 60 });
    const { confirmation } = await book("Gus", at(3, 9));
    await service.cancelBooking(confirmation.manageToken);
    expect((await settings.deleteMeetingTypeAction(typeId)).ok).toBe(false);
    expect((await actions.setLinkStateAction(typeId, "archived")).ok).toBe(true);
  });
});

describe("booking once", () => {
  it("answers a repeated request with the same booking, also when both arrive together", async () => {
    const input = { ...guest("Gus"), ...slotAt(at(3, 9)), idempotencyKey: "11111111-2222-4333-8444-555555555555" };
    const [a, b] = await Promise.all([bookSlot(host.slug, input), bookSlot(host.slug, input)]);
    const c = await bookSlot(host.slug, input);
    if (!a.ok || !b.ok || !c.ok) throw new Error("expected bookings");
    expect(new Set([a, b, c].map((item) => item.data.bookingId)).size).toBe(1);
    expect(new Set([a, b, c].map((item) => item.data.manageToken)).size).toBe(1);
    expect(outbox).toHaveLength(1);
    // The key is no way into somebody else's booking.
    expect((await bookSlot(host.slug, { ...input, guestEmail: "someone@else.test" })).ok).toBe(false);
  });

  it("connects the guest to People by address, not by name", async () => {
    const { booking } = await book("Gus", at(3, 9));
    const person = await prisma.eventParticipant.findFirstOrThrow({ where: { eventId: booking.eventId, emailAddress: "gus@guest.test" }, include: { contact: true } });
    expect(person.contact).toMatchObject({ emailAddress: "gus@guest.test", userId: host.id });
    const second = await book("Gustav", at(3, 12), { guestEmail: "gus@guest.test" });
    const again = await prisma.eventParticipant.findFirstOrThrow({ where: { eventId: second.booking.eventId, emailAddress: "gus@guest.test" } });
    expect(again.contactId).toBe(person.contactId);
  });
});

describe("isolation", () => {
  it("gives another user no way to a booking", async () => {
    const { booking } = await book("Gus", at(3, 9));
    const other = await makePerson("Oskar Other");
    const record = await prisma.meetingRecord.findFirstOrThrow({ where: { calendarEventId: booking.eventId } });
    session = { id: other.id };
    const answers = await Promise.all([
      actions.approveBookingAction(booking.id),
      actions.endBookingAction(booking.id, "cancel", ""),
      actions.moveBookingAction(booking.id, { startUtc: at(4, 9).toISOString(), endUtc: at(4, 10).toISOString() }),
      actions.bookingTimesAction(booking.id),
      actions.noShowAction(booking.id, true),
      actions.mailAgainAction(booking.id, "confirm"),
      actions.retryLinkAction(booking.eventId),
      actions.setLinkStateAction(typeId, "paused"),
      actions.duplicateLinkAction(typeId),
    ]);
    expect(answers.every((item) => !item.ok)).toBe(true);
    expect(await hostSide.listBookings(other.id)).toMatchObject({ requests: [], upcoming: [], history: [] });
    expect(await getBookingPassport({ id: other.id, email: other.email, name: "Oskar" }, record.id)).toBeNull();
    session = null;
    expect((await actions.endBookingAction(booking.id, "cancel", "")).ok).toBe(false);
    expect((await current(booking.eventId)).status).toBe("confirmed");
  });

  it("counts attempts in the database", async () => {
    const key = `test:${host.id}`;
    const results = await Promise.all([1, 2, 3, 4].map(() => sharedRateLimit(key, 2, 60_000)));
    expect(results.filter(Boolean)).toHaveLength(2);
  });
});

describe("Passport and assistant", () => {
  it("shows the host answers and earlier meetings, and marks ideas as suggestions", async () => {
    await setType({ questionsJson: JSON.stringify([{ id: "q1", label: "Topic", required: true, kind: "text" }]) });
    expect(await bookSlot(host.slug, { ...guest("Gus"), ...slotAt(at(3, 9)) })).toMatchObject({ ok: false, code: "invalid" });
    const { booking } = await book("Gus", at(3, 9), { answers: [{ questionId: "q1", answer: "Renewal of the lease" }, { questionId: "nope", answer: "x" }] });
    const record = await prisma.meetingRecord.findFirstOrThrow({ where: { calendarEventId: booking.eventId } });
    const passport = await getBookingPassport({ id: host.id, email: host.email, name: "Hanna Host" }, record.id);
    expect(passport).toMatchObject({ guest: { email: "gus@guest.test" }, answers: [{ label: "Topic", answer: "Renewal of the lease" }], previous: [] });
    expect(passport!.suggested.agenda).toContain("Renewal of the lease");
  });

  it("plans a booking by the link's name and books only when asked to", async () => {
    await book("Gus", at(3, 9));
    await prisma.meetingType.update({ where: { id: typeId }, data: { name: "Lease review" } });
    const plan = await planFromRequest(host.id, "Lease review with Gus next week");
    expect(plan.bookingType).toMatchObject({ slug: "call" });
    expect(plan.suggestions.slots.length).toBeGreaterThan(0);
    expect(await prisma.booking.count({ where: { organizerUserId: host.id } })).toBe(1);
    const slot = plan.suggestions.slots[0]!;
    const booked = await actions.bookForGuestAction({ typeSlug: "call", startUtc: slot.startUtc, endUtc: slot.endUtc, guestName: "Gus", guestEmail: "gus@guest.test", key: "aaaaaaaa-2222-4333-8444-555555555555" });
    expect(booked).toMatchObject({ ok: true, mail: "sent" });
  });

  it("finds the booking to cancel and leaves the decision to the host", async () => {
    const { booking } = await book("Gus", at(3, 9));
    const plan = await planFromRequest(host.id, "Cancel my call with Gus");
    expect(plan.change).toMatchObject({ intent: "cancel", bookings: [{ id: booking.id }] });
    expect((await current(booking.eventId)).status).toBe("confirmed");
  });
});
