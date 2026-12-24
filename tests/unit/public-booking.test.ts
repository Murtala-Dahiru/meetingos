import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/server/db";
import { at, guest, makeBookable, makePerson, slotAt } from "./calendar-fixtures";

/** Holds, pauses, room access, the app's own mail and organization links. The database is real; mail and video servers are stand-ins. */

vi.hoisted(() => {
  process.env.LIVEKIT_URL = "http://127.0.0.1:9";
  process.env.LIVEKIT_API_KEY = "test";
  process.env.LIVEKIT_API_SECRET = "test-secret-test-secret-test-secret";
  process.env.APP_URL = "http://localhost:3999";
});
const closed: string[] = [];
vi.mock("@/lib/server/meetings/livekit", async (original) => ({
  ...(await original<object>()),
  closeProviderRoom: async (room: string) => {
    closed.push(room);
    return true;
  },
  ensureProviderRoom: async () => ({ startedAtMs: 1 }),
  mintAccessToken: async () => "media-token",
  sendSignal: async () => undefined,
}));
let cookie: string | undefined;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (cookie ? { value: cookie } : undefined), set: () => undefined }), headers: async () => new Headers() }));
let session: { id: string } | null = null;
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session, getSessionClaims: async () => (session ? { sub: session.id } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const service = await import("@/lib/server/booking/service");
const { holdSlot, releaseHold, clearExpiredHolds } = await import("@/lib/server/booking/holds");
const { deliverDueMessages } = await import("@/lib/server/booking/messages");
const organizations = await import("@/lib/server/booking/organization");
const { cancelEvent } = await import("@/lib/server/calendar/operations");
const { ensureMeetingRoom } = await import("@/lib/server/meetings/authorization");
const { encodeGuestCookie } = await import("@/lib/server/meetings/guest-identity");
const joinRoute = await import("@/app/api/meetings/join/route");
const actions = await import("@/app/(app)/calendar/scheduling/actions");
const settings = await import("@/app/(app)/settings/scheduling/actions");
const { bookSlot, getBookingSlots } = service;

let host: Awaited<ReturnType<typeof makePerson>>;
let typeId = "";
const setType = (data: object) => prisma.meetingType.update({ where: { id: typeId }, data });
const key = (name: string) => `hold-key-${name.padEnd(12, "0")}`;
const hold = (name: string, start: Date, source = name) => holdSlot(host.slug, { meetingTypeSlug: "call", ...slotAt(start), holdKey: key(name), source });

beforeEach(async () => {
  closed.length = 0;
  host = await makePerson("Hanna Host");
  typeId = (await makeBookable(host.id)).type.id;
  session = { id: host.id };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function book(name: string, start: Date, extra: object = {}) {
  const result = await bookSlot(host.slug, { ...guest(name), ...slotAt(start), ...extra });
  if (!result.ok) throw new Error(`${result.code}: ${result.message}`);
  const booking = await prisma.booking.findUniqueOrThrow({ where: { id: result.data.bookingId }, include: { event: true, messages: true } });
  const record = await prisma.meetingRecord.findUnique({ where: { calendarEventId: booking.eventId }, include: { accessPolicy: true } });
  return { confirmation: result.data, booking, record };
}
async function offers(start: Date, slug = "call") {
  const result = await getBookingSlots(host.slug, slug, 10);
  if (!result.ok) throw new Error(result.message);
  return result.data.days.some((day) => day.slots.some((slot) => slot.startUtc === start.toISOString()));
}

describe("holding a time", () => {
  it("keeps it from others, lets its owner book, and is gone afterwards", async () => {
    const start = at(3, 9);
    expect(await hold("ann", start)).toMatchObject({ ok: true, data: { heldUntil: expect.any(String) } });
    expect(await offers(start)).toBe(false);
    expect(await hold("ben", start)).toMatchObject({ ok: false, code: "conflict" });
    expect(await bookSlot(host.slug, { ...guest("Ben"), ...slotAt(start) })).toMatchObject({ ok: false, code: "conflict" });
    await book("Ann", start, { holdKey: key("ann") });
    expect(await prisma.slotHold.count({ where: { organizerUserId: host.id } })).toBe(0);
  });

  it("gives one of two simultaneous guests the time", async () => {
    const results = await Promise.all([hold("ann", at(3, 9)), hold("ben", at(3, 9))]);
    expect(results.filter((item) => item.ok)).toHaveLength(1);
  });

  it("counts for nothing once it has run out, and is cleared", async () => {
    await hold("ann", at(3, 9));
    await prisma.slotHold.updateMany({ where: { organizerUserId: host.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await offers(at(3, 9))).toBe(true);
    await book("Ben", at(3, 9));
    // The guest whose hold ran out learns the truth, not a false confirmation.
    expect(await bookSlot(host.slug, { ...guest("Ann"), ...slotAt(at(3, 9)), holdKey: key("ann") })).toMatchObject({ ok: false, code: "conflict" });
    await clearExpiredHolds();
    expect(await prisma.slotHold.count({ where: { organizerUserId: host.id } })).toBe(0);
  });

  it("moves with the page, can't be prolonged, and is given back", async () => {
    const first = await hold("ann", at(3, 9));
    expect(await hold("ann", at(3, 9))).toEqual(first);
    await hold("ann", at(3, 12));
    expect([await offers(at(3, 9)), await offers(at(3, 12))]).toEqual([true, false]);
    await releaseHold(key("ann"));
    expect(await offers(at(3, 12))).toBe(true);
  });

  it("lets one visitor keep only a few, without stopping them from booking", async () => {
    for (const [index, name] of ["a", "b", "c"].entries()) expect(await hold(name, at(3, 9 + index), "same")).toMatchObject({ data: { heldUntil: expect.any(String) } });
    expect(await hold("d", at(4, 9), "same")).toEqual({ ok: true, data: { heldUntil: null } });
    expect(await hold("e", at(4, 9), "other")).toMatchObject({ data: { heldUntil: expect.any(String) } });
    await book("Dora", at(4, 12), { holdKey: key("d") });
  });

  it("asks for the access code, and stays out of the host's way", async () => {
    await hold("ann", at(3, 9));
    expect((await bookSlot(host.slug, { ...guest("Ben"), ...slotAt(at(3, 9)) }, { asHost: true })).ok).toBe(true);
    await settings.saveMeetingTypeAction(typeId, { name: "Call", slug: "call", durationMinutes: 60, visibility: "restricted", accessCode: "Harbour-7" });
    expect(await hold("cem", at(4, 9))).toMatchObject({ ok: false, code: "code" });
  });
});

describe("pauses between meetings", () => {
  it("keeps the pause a booked meeting asked for, whichever link comes next", async () => {
    await setType({ bufferBeforeMinutes: 30, bufferAfterMinutes: 30 });
    await prisma.meetingType.create({ data: { userId: host.id, slug: "quick", name: "Quick", durationMinutes: 15 } });
    await book("Ann", at(3, 9));
    expect(await offers(at(3, 10), "quick")).toBe(false);
    expect(await offers(at(3, 10, 15), "quick")).toBe(false);
    expect(await offers(at(3, 10, 30), "quick")).toBe(true);
    expect(await offers(at(3, 8, 15), "quick")).toBe(true);
    expect(await offers(at(3, 8, 30), "quick")).toBe(false);
    const quick = { ...guest("Ben"), meetingTypeSlug: "quick" };
    expect(await bookSlot(host.slug, { ...quick, ...slotAt(at(3, 10), 15) })).toMatchObject({ ok: false, code: "conflict" });
    expect((await bookSlot(host.slug, { ...quick, ...slotAt(at(3, 10, 30), 15) })).ok).toBe(true);
  });
});

describe("the meeting behind a booking", () => {
  /** Opens a link the way a visitor's browser does: no account, only the address from the confirmation. */
  const knock = async (body: { link: string } | { meetingId: string }, name = "Ann") => {
    session = null;
    cookie = encodeGuestCookie({ guestKey: `g_${name}_${host.slug}`, name });
    const response = await joinRoute.POST(new Request("http://test/", { method: "POST", body: JSON.stringify({ ...body, displayName: name }) }));
    session = { id: host.id };
    const answer = (await response.json()) as { ok: boolean; code?: string };
    return answer.ok ? "in" : answer.code;
  };
  const linkIn = (url: string | null) => ({ link: /^http:\/\/localhost:3999\/meet\/([A-Za-z0-9_-]{32})$/.exec(url!)![1]! });
  beforeEach(() => setType({ videoProvider: "meetingos" }));

  it("exists with a join link, and lets guests in as the link says", async () => {
    const { confirmation, record } = await book("Ann", at(3, 9));
    expect(await knock(linkIn(confirmation.joinUrl))).toBe("waiting-room");
    // Knowing the meeting's id, or inventing a link, opens nothing.
    expect(await knock({ meetingId: record!.id }, "Mallory")).toBe("link-required");
    expect(await knock({ link: "x".repeat(32) }, "Mallory")).toBe("link-required");

    await setType({ waitingRoom: false });
    const open = await book("Ben", at(3, 12));
    expect(await knock(linkIn(open.confirmation.joinUrl), "Ben")).toBe("in");
  });

  it("keeps meeting and link on a move, and opens again if it was tried out before", async () => {
    const { confirmation, booking, record } = await book("Ann", at(3, 9));
    const roomId = await ensureMeetingRoom(record!.id);
    await prisma.meetingRoom.update({ where: { id: roomId }, data: { status: "ended", endedAt: new Date() } });
    await prisma.meetingRecord.update({ where: { id: record!.id }, data: { status: "completed" } });
    expect((await service.rescheduleBooking(confirmation.manageToken, at(4, 9).toISOString(), at(4, 10).toISOString(), "Africa/Lagos")).ok).toBe(true);
    const records = await prisma.meetingRecord.findMany({ where: { calendarEventId: booking.eventId } });
    expect(records.map((item) => [item.id, item.scheduledStartUtc?.toISOString()])).toEqual([[record!.id, at(4, 9).toISOString()]]);
    expect(await knock(linkIn(confirmation.joinUrl))).toBe("waiting-room");
    const now = await prisma.booking.findFirstOrThrow({ where: { eventId: booking.eventId, status: "confirmed" } });
    expect(now.guestTimeZone).toBe("Africa/Lagos");
    expect(await prisma.calendarEvent.count({ where: { ownerUserId: host.id } })).toBe(1);
  });

  it.each(["guest", "host", "calendar"])("shuts the room when the %s cancels", async (who) => {
    const { confirmation, booking, record } = await book("Ann", at(3, 9));
    const roomId = await ensureMeetingRoom(record!.id);
    await prisma.meetingRoom.update({ where: { id: roomId }, data: { status: "active" } });
    const done = who === "guest" ? await service.cancelBooking(confirmation.manageToken) : who === "host" ? await service.hostCancel(host.id, booking.id, "") : await cancelEvent(host.id, booking.eventId, null, "all");
    expect(done.ok).toBe(true);
    expect(closed).toHaveLength(1);
    expect(await knock(linkIn(confirmation.joinUrl))).toBe("cancelled");
    expect(await offers(at(3, 9))).toBe(true);
  });
});

describe("what guests may change", () => {
  it("follows the link's settings on the server", async () => {
    await setType({ guestCanReschedule: false, guestCanCancel: false });
    const { confirmation, booking } = await book("Ann", at(3, 9));
    expect((await service.rescheduleBooking(confirmation.manageToken, at(4, 9).toISOString(), at(4, 10).toISOString())).ok).toBe(false);
    expect((await service.cancelBooking(confirmation.manageToken)).ok).toBe(false);
    expect((await service.cancelBooking("x".repeat(43))).ok).toBe(false);
    expect((await service.hostReschedule(host.id, booking.id, at(4, 9).toISOString(), at(4, 10).toISOString())).ok).toBe(true);
  });
});

describe("the public page", () => {
  it("carries no internal ids and shows a picture only when the host chose to", async () => {
    await prisma.personPhoto.create({ data: { userId: host.id, storageKey: `people/${host.id}/abcdefabcdef.png`, mimeType: "image/png" } });
    const before = await service.getPublicBookingProfile(host.slug);
    expect(before!.avatarUrl).toBeNull();
    await prisma.schedulingPreference.update({ where: { userId: host.id }, data: { bookingUsePhoto: true } });
    const after = await service.getPublicBookingProfile(host.slug);
    expect(after!.avatarUrl).toContain(`/api/book/${host.slug}/photo`);
    for (const secret of [host.id, typeId, host.email]) expect(JSON.stringify(after)).not.toContain(secret);
  });
});

describe("the host's notices", () => {
  it("arrive unless the host switched bookings off, and never decide over a booking", async () => {
    const notices = () => prisma.notification.count({ where: { userId: host.id, kind: "calendar" } });
    const { confirmation } = await book("Ann", at(3, 9));
    expect(await notices()).toBe(1);
    await prisma.accountPreference.create({ data: { userId: host.id, notificationsJson: JSON.stringify({ bookings: { app: false } }) } });
    expect((await service.cancelBooking(confirmation.manageToken)).ok).toBe(true);
    await book("Ben", at(3, 12));
    expect(await notices()).toBe(1);
  });
});

describe("the app's own mail", () => {
  const sent: { url: string; key: string; body: { from: string; to: string[]; subject: string; text: string; reply_to?: string; attachments?: { filename: string }[] } }[] = [];
  let status = 200;
  beforeEach(() => {
    sent.length = 0;
    status = 200;
    vi.stubEnv("MAIL_API_KEY", "test-key");
    vi.stubEnv("MAIL_FROM", "bookings@meetingos.test");
    vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string>; body: string }) => {
      // The host's open pages are told of news over the network as well. That isn't mail.
      if (!String(url).startsWith("https://api.resend.com/")) return new Response("{}");
      sent.push({ url, key: init.headers["Idempotency-Key"]!, body: JSON.parse(init.body) });
      return new Response("{}", { status });
    });
  });

  it("tells guest and host when the host has no mailbox", async () => {
    await setType({ videoProvider: "meetingos" });
    const { confirmation } = await book("Ann", at(3, 9), { guestTimeZone: "Asia/Tokyo" });
    expect(confirmation.guestEmailStatus).toBe("sent");
    const toGuest = sent.find((item) => item.body.to[0] === "ann@guest.test")!;
    const toHost = sent.find((item) => item.body.to[0] === host.email)!;
    expect(sent).toHaveLength(2);
    expect(toGuest.body).toMatchObject({ from: '"Hanna Host via MeetingOS" <bookings@meetingos.test>', reply_to: host.email, attachments: [{ filename: "invite.ics" }] });
    expect(toGuest.body.text).toContain(confirmation.joinUrl!);
    expect(toGuest.body.text).toContain(`/book/manage?token=${confirmation.manageToken}`);
    expect(toGuest.body.text).toMatch(/18:00|6:00/); // 9:00 UTC in Tokyo
    expect(toHost.body.subject).toBe("Ann booked Call");
    expect(toHost.body.text).not.toContain(confirmation.manageToken);
  });

  it("repeats a refused mail with the same key, and nothing twice", async () => {
    status = 500;
    const { confirmation, booking } = await book("Ann", at(3, 9));
    expect(confirmation.guestEmailStatus).toBe("failed");
    status = 200;
    const failed = sent.map((item) => item.key).sort();
    await prisma.bookingMessage.updateMany({ where: { bookingId: booking.id, attempts: { gt: 0 } }, data: { nextAttemptAt: new Date(0) } });
    sent.length = 0;
    expect(await deliverDueMessages({ userId: host.id })).toBe(2);
    expect(sent.map((item) => item.key).sort()).toEqual(failed);
    expect(await deliverDueMessages({ userId: host.id })).toBe(0);
  });

  it("leaves hosts alone who don't want mail, and never lets a name add a header", async () => {
    await prisma.schedulingPreference.update({ where: { userId: host.id }, data: { bookingEmails: false } });
    await prisma.user.update({ where: { id: host.id }, data: { name: 'Eve" <evil@x.test>,\r\nBcc: a' } });
    const { confirmation } = await book("Ann", at(3, 9));
    await service.cancelBooking(confirmation.manageToken);
    expect(sent.map((item) => item.body.to[0])).toEqual(["ann@guest.test", "ann@guest.test"]);
    expect(sent[0]!.body.from).toMatch(/^"[^"<>\r\n]*" <bookings@meetingos\.test>$/);
  });

  it("records the confirmation with the booking, so a stopped server still sends it", async () => {
    const { booking } = await book("Ann", at(3, 9));
    const confirm = booking.messages.find((item) => item.kind === "confirm")!;
    await prisma.bookingMessage.update({ where: { id: confirm.id }, data: { status: "queued", attempts: 0, nextAttemptAt: new Date(0) } });
    sent.length = 0;
    expect(await deliverDueMessages({ userId: host.id })).toBe(1);
    expect(sent[0]!.body.subject).toBe("Confirmed: Call with Hanna Host");
  });
});

describe("links of an organization", () => {
  let orgId = "";
  let admin: typeof host;
  const link = (extra: object = {}) => ({ name: "Call", slug: "call", durationMinutes: 60, organizationId: orgId, ...extra });
  beforeEach(async () => {
    orgId = (await prisma.organization.create({ data: { name: "Harbour Ltd" } })).id;
    admin = await makePerson("Ada Admin");
    await prisma.membership.createMany({ data: [{ userId: admin.id, organizationId: orgId, role: "admin" }, { userId: host.id, organizationId: orgId, role: "member" }] });
  });
  const allowMembers = () => organizations.saveBookingPolicy(admin.id, orgId, { createLinks: "everyone", minimumNoticeHours: 48, maximumAdvanceDays: 5, requireWaitingRoom: true });

  it("are published only by those the organization allows, and only by its members", async () => {
    expect((await settings.saveMeetingTypeAction(typeId, link())).ok).toBe(false);
    await allowMembers();
    expect((await settings.saveMeetingTypeAction(typeId, link())).ok).toBe(true);
    const stranger = await makePerson("Sam Stranger");
    session = { id: stranger.id };
    expect((await settings.saveMeetingTypeAction(null, link())).ok).toBe(false);
    expect((await actions.saveBookingPolicyAction(orgId, { createLinks: "everyone", minimumNoticeHours: null, maximumAdvanceDays: null, requireWaitingRoom: false })).ok).toBe(false);
    expect((await actions.setOrganizationLinkAction(typeId, false)).ok).toBe(false);
    expect(await organizations.getOrganizationBooking(stranger.id)).toEqual([]);
    // Members see the rules that apply to them, not each other's links.
    expect((await organizations.getOrganizationBooking(host.id))[0]).toMatchObject({ manages: false, mayPublish: true, links: [] });
  });

  it("follow the organization's rules, and their meetings belong to it", async () => {
    await allowMembers();
    await setType({ organizationId: orgId, videoProvider: "meetingos", waitingRoom: false, minimumNoticeHours: 1 });
    expect(await offers(at(1, 12))).toBe(false);
    expect(await offers(at(8, 12))).toBe(false);
    const { booking, record } = await book("Ann", at(3, 12));
    expect([booking.orgId, booking.event.orgId, record!.organizationId]).toEqual([orgId, orgId, orgId]);
    expect(record!.accessPolicy!.waitingRoomEnabled).toBe(true);
    expect((await organizations.getOrganizationBooking(admin.id))[0]).toMatchObject({ manages: true, links: [{ hostName: "Hanna Host", upcoming: 1 }] });
  });

  it("stop when an admin pauses them or the host leaves", async () => {
    await organizations.saveBookingPolicy(admin.id, orgId, { createLinks: "admins", minimumNoticeHours: null, maximumAdvanceDays: null, requireWaitingRoom: false });
    await setType({ organizationId: orgId });
    session = { id: admin.id };
    expect((await actions.setOrganizationLinkAction(typeId, false)).ok).toBe(true);
    expect((await getBookingSlots(host.slug, "call")).ok).toBe(false);
    session = { id: host.id };
    expect((await actions.setLinkStateAction(typeId, "live")).ok).toBe(false);
    expect((await settings.saveMeetingTypeAction(typeId, link({ isActive: true }))).ok).toBe(false);

    await setType({ isActive: true });
    expect((await getBookingSlots(host.slug, "call", 5)).ok).toBe(true);
    await prisma.membership.deleteMany({ where: { userId: host.id, organizationId: orgId } });
    expect((await getBookingSlots(host.slug, "call", 5)).ok).toBe(false);
    expect(await bookSlot(host.slug, { ...guest("Ann"), ...slotAt(at(3, 9)) })).toMatchObject({ ok: false, code: "not-found" });
    expect((await service.getPublicBookingProfile(host.slug))!.meetingTypes).toHaveLength(0);
  });
});
