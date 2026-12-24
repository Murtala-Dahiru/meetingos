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

const service = await import("@/lib/server/booking/service");
const hostSide = await import("@/lib/server/booking/host");
const { deliverDueMessages } = await import("@/lib/server/booking/messages");
const { updateEvent } = await import("@/lib/server/calendar/operations");
const { bookSlot } = service;

let host: Awaited<ReturnType<typeof makePerson>>;
let typeId = "";
const setType = (data: object) => prisma.meetingType.update({ where: { id: typeId }, data });

beforeEach(async () => {
  outbox.length = 0;
  outcome = "sent";
  host = await makePerson("Hanna Host");
  typeId = (await makeBookable(host.id)).type.id;
});

async function book(name: string, start: Date, extra: object = {}) {
  const result = await bookSlot(host.slug, { ...guest(name), ...slotAt(start), ...extra });
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: result.data.bookingId }, include: { event: true, messages: true } });
  return { confirmation: result.data, booking };
}
const current = (eventId: string) => prisma.booking.findFirstOrThrow({ where: { eventId, status: { not: "rescheduled" } }, orderBy: { createdAt: "desc" }, include: { messages: true, event: true } });

describe("approval", () => {
  beforeEach(() => setType({ requiresApproval: true }));

  it("holds the time without a meeting, then confirms with everything", async () => {
    const { confirmation, booking } = await book("Gus", at(3, 9));
    expect(confirmation).toMatchObject({ status: "pending", joinUrl: null });
    expect(booking.event.status).toBe("tentative");
    expect(await prisma.meetingRecord.count({ where: { calendarEventId: booking.eventId } })).toBe(0);
    expect(await service.getGuestIcs(booking.eventId)).toBeNull();
    expect(outbox.map((mail) => mail.subject)).toEqual(["Request sent: Call with Hanna Host"]);
    expect(await bookSlot(host.slug, { ...guest("Mia"), ...slotAt(at(3, 9)) })).toMatchObject({ ok: false, code: "conflict" });

    // The calendar may not confirm it past the guest's mail and the record.
    expect((await updateEvent(host.id, booking.eventId, null, "all", { status: "confirmed" })).ok).toBe(false);

    const [one, two] = await Promise.all([service.approveBooking(host.id, booking.id), service.approveBooking(host.id, booking.id)]);
    expect([one.ok, two.ok].sort()).toEqual([false, true]);
    expect(await prisma.meetingRecord.count({ where: { calendarEventId: booking.eventId } })).toBe(1);
    expect(outbox.at(-1)!.subject).toBe("Confirmed: Call with Hanna Host");
    expect(outbox.at(-1)!.ics).toContain("METHOD:REQUEST");
  });

  it("answers before the mail goes out, and sends it once", async () => {
    const { booking } = await book("Gus", at(3, 9));
    outbox.length = 0;
    const work: (() => Promise<void>)[] = [];
    expect(await service.approveBooking(host.id, booking.id, { later: (run) => work.push(run) })).toEqual({ ok: true, data: { guestEmailStatus: "queued" } });
    expect((await current(booking.eventId)).status).toBe("confirmed");
    expect(outbox).toHaveLength(0);
    // The regular run leaves it to the work that follows the answer.
    expect(await deliverDueMessages({ userId: host.id })).toBe(0);
    await work[0]!();
    await prisma.bookingMessage.updateMany({ where: { bookingId: booking.id, kind: "confirm" }, data: { nextAttemptAt: new Date(0) } });
    await deliverDueMessages({ userId: host.id });
    expect(outbox.map((mail) => mail.subject)).toEqual(["Confirmed: Call with Hanna Host"]);
    expect(await prisma.notification.count({ where: { userId: host.id, title: "Gus was not emailed" } })).toBe(0);
  });

  it("still sends the confirmation when the server stops after answering", async () => {
    const { booking } = await book("Gus", at(3, 9));
    outbox.length = 0;
    await service.approveBooking(host.id, booking.id, { later: () => undefined });
    await prisma.bookingMessage.updateMany({ where: { bookingId: booking.id, kind: "confirm" }, data: { nextAttemptAt: new Date(0) } });
    expect(await deliverDueMessages({ userId: host.id })).toBe(1);
    expect(outbox.map((mail) => mail.subject)).toEqual(["Confirmed: Call with Hanna Host"]);
  });

  it("tells the host afterwards when the guest was not emailed", async () => {
    const { booking } = await book("Gus", at(3, 9));
    outcome = "no-account";
    let work = async () => {};
    await service.approveBooking(host.id, booking.id, { later: (run) => (work = run) });
    await work();
    const news = await prisma.notification.findFirstOrThrow({ where: { userId: host.id, title: "Gus was not emailed" } });
    expect(news.body).toContain("No mailbox is connected.");
    expect((await current(booking.eventId)).status).toBe("confirmed");
  });

  it("frees the time and tells the guest why when declined", async () => {
    const { booking } = await book("Gus", at(3, 9));
    expect((await service.declineBooking(host.id, booking.id, "Travelling that day")).ok).toBe(true);
    expect(outbox.at(-1)!.lines.join("\n")).toContain("Travelling that day");
    expect((await bookSlot(host.slug, { ...guest("Mia"), ...slotAt(at(3, 9)) })).ok).toBe(true);
  });

  it("expires requests nobody answered", async () => {
    const { booking } = await book("Gus", at(3, 9));
    await prisma.booking.update({ where: { id: booking.id }, data: { eventStartUtc: new Date(Date.now() - 1000) } });
    expect(await service.expireRequests(host.id)).toBe(1);
    expect((await current(booking.eventId)).status).toBe("expired");
  });
});

describe("guest mail", () => {
  it("plans a reminder, moves it with the booking and drops it on cancel", async () => {
    await setType({ guestReminders: "1440,60", followUpMessage: "Thanks for your time" });
    const { confirmation, booking } = await book("Gus", at(4, 9));
    const due = (messages: { kind: string; dueAt: Date }[]) => messages.filter((item) => item.kind === "reminder").map((item) => item.dueAt.toISOString()).sort();
    expect(due(booking.messages)).toEqual([at(3, 9), at(4, 8)].map((date) => date.toISOString()));
    await service.rescheduleBooking(confirmation.manageToken, at(5, 9).toISOString(), at(5, 10).toISOString());
    const moved = await current(booking.eventId);
    expect(due(moved.messages)).toEqual([at(4, 9), at(5, 8)].map((date) => date.toISOString()));
    // The host drags it in the calendar.
    expect((await updateEvent(host.id, booking.eventId, null, "all", { startUtc: at(6, 9).toISOString(), endUtc: at(6, 10).toISOString() })).ok).toBe(true);
    expect(due((await current(booking.eventId)).messages)).toEqual([at(5, 9), at(6, 8)].map((date) => date.toISOString()));

    await prisma.bookingMessage.updateMany({ where: { booking: { eventId: booking.eventId }, status: "queued" }, data: { nextAttemptAt: new Date(0) } });
    outbox.length = 0;
    const id = (await current(booking.eventId)).id;
    await service.hostCancel(host.id, id, "Office closed");
    expect(outbox.map((mail) => mail.subject)).toEqual(["Cancelled: Call with Hanna Host"]);
    await deliverDueMessages({ userId: host.id });
    expect(outbox).toHaveLength(1);
  });

  it("sends a due reminder once with two runs at a time, and retries a failure", async () => {
    const { booking } = await book("Gus", at(4, 9));
    const reminder = booking.messages.find((item) => item.kind === "reminder")!;
    const dueNow = () => prisma.bookingMessage.update({ where: { id: reminder.id }, data: { nextAttemptAt: new Date(0) } });
    outbox.length = 0;
    outcome = "failed";
    await dueNow();
    await deliverDueMessages({ userId: host.id });
    expect(await prisma.bookingMessage.findUniqueOrThrow({ where: { id: reminder.id } })).toMatchObject({ status: "queued", attempts: 1, sentAt: null });
    await deliverDueMessages({ userId: host.id }); // its pause isn't over
    expect(outbox).toHaveLength(1);
    outcome = "sent";
    await dueNow();
    await Promise.all([deliverDueMessages({ userId: host.id }), deliverDueMessages({ userId: host.id })]);
    expect(outbox).toHaveLength(2);
    expect((await prisma.bookingMessage.findUniqueOrThrow({ where: { id: reminder.id } })).status).toBe("sent");
  });

  it.each(["no-account", "failed", "unconfirmed", "sample"])("keeps the booking and reports %s mail as it is", async (state) => {
    outcome = state;
    const { confirmation } = await book("Gus", at(3, 9));
    expect(confirmation).toMatchObject({ status: "confirmed", guestEmailStatus: state });
  });

  it("asks nobody to come to a meeting they missed by reminder", async () => {
    const { booking } = await book("Gus", at(3, 9));
    expect((await hostSide.setNoShow(host.id, booking.id, true)).ok).toBe(false); // not before it starts
    await prisma.booking.update({ where: { id: booking.id }, data: { eventStartUtc: new Date(Date.now() - 1000) } });
    expect((await hostSide.setNoShow(host.id, booking.id, true)).ok).toBe(true);
    expect((await hostSide.getInsights(host.id, "UTC")).noShow).toBe(1);
    expect(await hostSide.mailAgain(host.id, booking.id, "rebook")).toMatchObject({ ok: true, outcome: "sent" });
    expect(outbox.at(-1)!.lines.join("\n")).toContain(`/book/${host.slug}/call`);
    expect((await hostSide.setNoShow(host.id, booking.id, false)).ok).toBe(true);
  });
});
