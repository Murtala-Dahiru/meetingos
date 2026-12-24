import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/server/db";
import { at, guest, makeBookable, makePerson, slotAt } from "./calendar-fixtures";
import { connectZoom, FakeZoom, skipPause, zoomWebhook } from "./fake-zoom";

const outbox: { to: string; subject: string; lines: (string | null)[] }[] = [];
vi.mock("@/lib/server/calendar/mail", async (original) => ({
  ...(await original<object>()),
  sendCalendarMail: async (_user: string, mail: (typeof outbox)[number]) => {
    outbox.push(mail);
    return "sent";
  },
}));

const { bookSlot, cancelBooking, rescheduleBooking } = await import("@/lib/server/booking/service");
const { deliverDueBookingWork } = await import("@/lib/server/booking/work");
const { timing } = await import("@/lib/server/inbox/providers/http");
const webhook = await import("@/app/api/webhooks/zoom/route");

let host: Awaited<ReturnType<typeof makePerson>>;
let zoom: FakeZoom;
let day = 2;

beforeAll(() => {
  process.env.ZOOM_WEBHOOK_SECRET = "hook-secret";
  timing.sleep = async () => undefined;
});
beforeEach(async () => {
  zoom = new FakeZoom();
  zoom.install();
  outbox.length = 0;
  host = await makePerson("Zoe Host");
  const { type } = await makeBookable(host.id);
  await prisma.meetingType.update({ where: { id: type.id }, data: { videoProvider: "zoom" } });
  day += 1;
});
afterEach(() => vi.unstubAllGlobals());

const book = async (name = "Gale") => {
  const result = await bookSlot(host.slug, { ...guest(name), ...slotAt(at(day, 10)) });
  if (!result.ok) throw new Error(result.message);
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: result.data.bookingId }, include: { event: { include: { conference: true } } } });
  return { confirmation: result.data, booking, event: booking.event };
};

describe("Zoom connection", () => {
  it("stores tokens encrypted and refuses a state twice or from someone else", async () => {
    expect(await connectZoom(host.id)).toEqual({ ok: true });
    const row = await prisma.conferencingConnection.findFirstOrThrow({ where: { userId: host.id } });
    expect(row.emailAddress).toBe("host@zoom.test");
    expect(JSON.stringify(row)).not.toContain(zoom.accessToken);
    expect(JSON.stringify(row)).not.toContain(zoom.refreshToken);
    const { startAuthorization } = await import("@/lib/server/inbox/providers/oauth");
    const { completeZoomConnection } = await import("@/lib/server/conferencing/connections");
    const state = new URL(await startAuthorization(host.id, "zoom", null)).searchParams.get("state")!;
    const other = await makePerson("Other");
    expect(await completeZoomConnection(other.id, { state, code: "good-code" })).toEqual({ ok: false, reason: "expired" });
    expect(await connectZoom(host.id, "bad-code")).toEqual({ ok: false, reason: "failed" });
  });

  it("refreshes an expired token once when two bookings need it together", async () => {
    await connectZoom(host.id);
    await prisma.conferencingConnection.updateMany({ where: { userId: host.id }, data: { tokenExpiresAt: new Date(0) } });
    const both = await Promise.all([bookSlot(host.slug, { ...guest("Ann"), ...slotAt(at(day, 8)) }), bookSlot(host.slug, { ...guest("Ben"), ...slotAt(at(day, 12)) })]);
    expect(both.map((item) => item.ok && item.data.joinUrl?.startsWith("https://us05web.zoom.us/j/"))).toEqual([true, true]);
    expect(zoom.requests.filter((item) => item === "POST /oauth/token")).toHaveLength(2); // connect, one refresh
  });
});

describe("bookings with Zoom", () => {
  it("creates one meeting, tells the guest the join link and nobody the host link", async () => {
    await connectZoom(host.id);
    const { confirmation, event } = await book();
    expect(confirmation.joinUrl).toBe(event.conference!.joinUrl);
    expect(confirmation.linkPending).toBe(false);
    expect(zoom.meetings.size).toBe(1);
    expect([...zoom.meetings.values()][0]).toMatchObject({ type: 2, duration: 60, start_time: at(day, 10).toISOString().replace(".000Z", "Z") });
    expect(outbox).toHaveLength(1);
    expect(outbox[0]!.lines.join("\n")).toContain(confirmation.joinUrl!);
    expect(JSON.stringify([confirmation, outbox, event])).not.toContain("HOST-ONLY-SECRET");
  });

  it("moves the same meeting, and deletes it on cancel", async () => {
    await connectZoom(host.id);
    const { confirmation, event } = await book();
    const moved = await rescheduleBooking(confirmation.manageToken, at(day, 15).toISOString(), at(day, 16).toISOString());
    expect(moved.ok).toBe(true);
    const after = await prisma.eventConference.findUniqueOrThrow({ where: { eventId: event.id } });
    expect(after.providerMeetingId).toBe(event.conference!.providerMeetingId);
    expect(zoom.meetings.size).toBe(1);
    expect(zoom.meetings.get(after.providerMeetingId!)).toMatchObject({ start_time: at(day, 15).toISOString().replace(".000Z", "Z") });
    expect((await cancelBooking(confirmation.manageToken)).ok).toBe(true);
    expect(zoom.meetings.size).toBe(0);
    expect((await prisma.calendarEvent.findUniqueOrThrow({ where: { id: event.id } })).videoUrl).toBeNull();
  });

  it("keeps the booking when Zoom is down, says so, and sends the link later once", async () => {
    await connectZoom(host.id);
    zoom.offline = true;
    const { confirmation, event } = await book();
    expect(confirmation).toMatchObject({ status: "confirmed", joinUrl: null, linkPending: true });
    expect(outbox[0]!.lines.join("\n")).toContain("isn't ready yet");
    expect(await prisma.notification.count({ where: { userId: host.id, title: { startsWith: "No Zoom link yet" } } })).toBe(1);
    // Not before its pause is over, and not while Zoom is still down.
    await deliverDueBookingWork({ userId: host.id });
    await skipPause(event.id);
    await deliverDueBookingWork({ userId: host.id });
    expect(outbox).toHaveLength(1);
    zoom.offline = false;
    await skipPause(event.id);
    await Promise.all([deliverDueBookingWork({ userId: host.id }), deliverDueBookingWork({ userId: host.id })]);
    await deliverDueBookingWork({ userId: host.id });
    expect(zoom.meetings.size).toBe(1);
    const links = outbox.filter((mail) => mail.subject.startsWith("Video link"));
    expect(links).toHaveLength(1);
    expect(links[0]!.lines.join("\n")).toContain("https://us05web.zoom.us/j/");
  });

  it("waits for a reconnect when access was withdrawn, then recovers", async () => {
    await connectZoom(host.id);
    zoom.revoked = true;
    zoom.accessToken = "ended";
    const { confirmation, event } = await book();
    expect(confirmation.linkPending).toBe(true);
    expect((await prisma.conferencingConnection.findFirstOrThrow({ where: { userId: host.id } })).status).toBe("needs-reconnect");
    zoom.revoked = false;
    expect(await connectZoom(host.id)).toEqual({ ok: true });
    await deliverDueBookingWork({ userId: host.id });
    expect((await prisma.calendarEvent.findUniqueOrThrow({ where: { id: event.id } })).videoUrl).toContain("zoom.us/j/");
  });

  it("never passes on a join address outside Zoom", async () => {
    await connectZoom(host.id);
    zoom.badJoinUrl = true;
    const { confirmation, event } = await book();
    expect(confirmation.joinUrl).toBeNull();
    expect(event.conference!.status).toBe("failed");
    expect(JSON.stringify(outbox)).not.toContain("evil.test");
  });

  it("makes a new meeting when the old one was deleted at Zoom before a move", async () => {
    await connectZoom(host.id);
    const { confirmation, event } = await book();
    zoom.meetings.clear();
    await rescheduleBooking(confirmation.manageToken, at(day, 18).toISOString(), at(day, 19).toISOString());
    const after = await prisma.eventConference.findUniqueOrThrow({ where: { eventId: event.id } });
    expect(after.status).toBe("ready");
    expect(after.joinUrl).not.toBe(event.conference!.joinUrl);
  });
});

describe("Zoom webhook", () => {
  it("accepts only fresh, correctly signed messages", async () => {
    const body = { event: "meeting.deleted", payload: { object: { id: 1 } } };
    expect((await webhook.POST(zoomWebhook(body, { secret: "wrong" }))).status).toBe(401);
    expect((await webhook.POST(zoomWebhook(body, { at: Date.now() - 10 * 60_000 }))).status).toBe(401);
    expect((await webhook.POST(new Request("http://localhost", { method: "POST", body: "{}" }))).status).toBe(401);
  });

  it("answers the address check, but signs nothing that looks like a message", async () => {
    const good = await webhook.POST(zoomWebhook({ event: "endpoint.url_validation", payload: { plainToken: "qgg8vlvZRS6UYooatFL8Aw" } }));
    expect(await good.json()).toMatchObject({ plainToken: "qgg8vlvZRS6UYooatFL8Aw", encryptedToken: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect((await webhook.POST(zoomWebhook({ event: "endpoint.url_validation", payload: { plainToken: 'v0:1:{"event":"x"}' } }))).status).toBe(400);
  });

  it("takes a link out of use when its meeting was deleted in Zoom", async () => {
    await connectZoom(host.id);
    const { booking, event } = await book();
    const body = { event: "meeting.deleted", payload: { object: { id: Number(event.conference!.providerMeetingId) } } };
    expect((await webhook.POST(zoomWebhook(body))).status).toBe(204);
    expect((await webhook.POST(zoomWebhook(body))).status).toBe(204);
    expect((await prisma.calendarEvent.findUniqueOrThrow({ where: { id: event.id } })).videoUrl).toBeNull();
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).linkOwed).toBe(true);
    expect(await prisma.notification.count({ where: { userId: host.id, title: { startsWith: "Zoom link removed" } } })).toBe(1);
  });

  it("deletes the connection when the app was removed at Zoom", async () => {
    await connectZoom(host.id);
    const body = { event: "app_deauthorized", payload: { user_id: "zoom-user-1", account_id: "a", client_id: "c", deauthorization_time: new Date().toISOString() } };
    expect((await webhook.POST(zoomWebhook(body))).status).toBe(204);
    expect(await prisma.conferencingConnection.count({ where: { userId: host.id } })).toBe(0);
  });
});
