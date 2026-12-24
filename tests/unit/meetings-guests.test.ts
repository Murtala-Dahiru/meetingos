/** Browser guests: what a meeting link gives, and what it never does. Real database, media server replaced. */
import { readFileSync } from "node:fs";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
const who = vi.hoisted(() => ({ user: null as { id: string; email: string; name: string } | null, cookies: new Map<string, string>() }));
const media = vi.hoisted(() => ({ removed: [] as string[], webhook: null as object | null }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => who.user, getSessionClaims: async () => (who.user ? { sub: who.user.id } : null) }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (who.cookies.has(name) ? { value: who.cookies.get(name) } : undefined),
    set: (name: string, value: string) => void who.cookies.set(name, value),
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/server/meetings/livekit", async (original) => ({
  ...(await original<object>()),
  livekitConfigured: () => true,
  ensureProviderRoom: async () => ({ startedAtMs: 1 }),
  mintAccessToken: async (grant: object) => JSON.stringify(grant),
  mediaUrl: () => "ws://test",
  sendSignal: async () => undefined,
  currentConnection: async () => null,
  closeProviderRoom: async () => true,
  muteMicrophone: async () => 1,
  updateProviderParticipant: async () => undefined,
  removeProviderParticipant: async (_room: string, identity: string) => void media.removed.push(identity),
  receiveWebhook: async () => media.webhook,
}));

const { prisma } = await import("@/lib/server/db");
const { hashPassword, hashSessionToken } = await import("@/lib/server/crypto");
const { endMeeting } = await import("@/lib/server/meetings/lifecycle");
const { linkTokenFor } = await import("@/lib/server/meetings/guest-access");
const { resolveWorkspaceAccess } = await import("@/lib/server/meetings/workspace-access");
const { resolveRequester } = await import("@/lib/server/meetings/authorization");
const { makePerson } = await import("./calendar-fixtures");
const routes = {
  join: await import("@/app/api/meetings/join/route"),
  access: await import("@/app/api/meetings/[id]/access/route"),
  host: await import("@/app/api/meetings/[id]/host/route"),
  state: await import("@/app/api/meetings/[id]/state/route"),
  chat: await import("@/app/api/meetings/[id]/chat/route"),
  transcript: await import("@/app/api/meetings/[id]/transcript/route"),
  passport: await import("@/app/api/meetings/[id]/passport/route"),
  recordings: await import("@/app/api/meetings/[id]/recordings/route"),
  webhook: await import("@/app/api/meetings/livekit-webhook/route"),
};

type Person = Awaited<ReturnType<typeof makePerson>>;
/** A browser: its own cookies, signed in or not. */
type Browser = { person: Person | null; cookies: Map<string, string> };
type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- answers of many different endpoints
type Answer = { status: number; body: any };

const browser = (person: Person | null = null): Browser => ({ person, cookies: new Map() });
let host: Person, member: Person, stranger: Person, orgId: string;
let ip = 0;
let number = 0;

const become = (by: Browser) => {
  who.user = by.person && { id: by.person.id, email: by.person.email, name: "Test Person" };
  who.cookies = by.cookies;
};
async function call(handler: Handler, by: Browser, id: string, body?: object, query = ""): Promise<Answer> {
  become(by);
  const response = await handler(new Request(`http://test/${query}`, body ? { method: "POST", body: JSON.stringify(body) } : undefined), { params: Promise.resolve({ id }) });
  return { status: response.status, body: await response.json().catch(() => null) };
}
async function join(by: Browser, body: { link?: string; meetingId?: string; displayName?: string; passcode?: string }): Promise<Answer> {
  become(by);
  ip += 1;
  const response = await routes.join.POST(new Request("http://test/", { method: "POST", headers: { "x-forwarded-for": `10.1.${ip >> 8}.${ip & 255}` }, body: JSON.stringify({ displayName: "Gina", ...body }) }));
  return { status: response.status, body: await response.json() };
}
const act = (by: Browser, id: string, body: object) => call(routes.host.POST, by, id, body);
const manage = (by: Browser, id: string, body: object) => call(routes.access.POST, by, id, body);
const tokenIn = (path: string) => path.split("/").at(-1)!;

async function makeMeeting(policy: Record<string, unknown> = {}, more: Record<string, unknown> = {}) {
  number += 1;
  const record = await prisma.meetingRecord.create({
    data: {
      userId: host.id, organizationId: orgId, title: "Secret plans", origin: "scheduled", status: "scheduled", scheduledStartUtc: new Date(), ...more,
      accessPolicy: { create: { waitingRoomEnabled: false, ...policy } },
      room: { create: { providerRoomId: `mtg_guest_${number}`, status: "active" } },
    },
    include: { room: true },
  });
  return { id: record.id, roomId: record.room!.id, link: await linkTokenFor(record.id) };
}

beforeAll(async () => {
  [host, member, stranger] = await Promise.all([makePerson("Guest Host"), makePerson("Guest Member"), makePerson("Guest Stranger")]);
  orgId = (await prisma.membership.findFirstOrThrow({ where: { userId: host.id } })).organizationId;
  await prisma.membership.create({ data: { userId: member.id, organizationId: orgId, role: "member" } });
});
beforeEach(() => {
  media.removed.length = 0;
});

describe("the link", () => {
  it("lets a guest without an account into the real room, as a guest only", async () => {
    const meeting = await makeMeeting();
    const answer = await join(browser(), { link: meeting.link, displayName: "Gina" });
    expect(answer).toMatchObject({ status: 200, body: { ok: true, participant: { role: "guest", name: "Gina" } } });
    // The media token is for this room, carries no other rights, and no secret of the link.
    expect(JSON.parse(answer.body.token)).toMatchObject({ room: `mtg_guest_${number}`, metadata: { role: "guest" } });
    expect(JSON.stringify(answer.body)).not.toContain(meeting.link);
  });

  it("is stored as a hash only", async () => {
    const meeting = await makeMeeting();
    const rows = await prisma.meetingLink.findMany({ where: { meetingRecordId: meeting.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]!.tokenHash).toBe(hashSessionToken(meeting.link));
    expect(JSON.stringify(rows)).not.toContain(meeting.link);
    expect(meeting.link).not.toContain(meeting.id);
  });

  it("says the same for a wrong secret, a meeting's id and an id that doesn't exist", async () => {
    const meeting = await makeMeeting({ passcodeHash: hashPassword("open-sesame") });
    const [cancelled, over] = [await makeMeeting({}, { status: "cancelled" }), await makeMeeting({}, { status: "completed" })];
    const answers = await Promise.all([1]).then(async () => [
      await join(browser(), { link: "A".repeat(32) }),
      await join(browser(), { link: meeting.id }),
      await join(browser(), { meetingId: meeting.id }),
      await join(browser(), { meetingId: crypto.randomUUID() }),
      await join(browser(), { meetingId: cancelled.id }),
      await join(browser(), { meetingId: over.id }),
      await join(browser(stranger), { meetingId: cancelled.id }),
    ]);
    for (const answer of answers) expect(answer).toEqual(answers[0]);
    expect(answers[0]).toMatchObject({ status: 403, body: { code: "link-required" } });
  });

  it("opens one meeting and no other", async () => {
    const [mine, other] = [await makeMeeting(), await makeMeeting()];
    const guest = browser();
    expect((await join(guest, { link: mine.link })).status).toBe(200);
    expect(await join(guest, { meetingId: other.id })).toMatchObject({ status: 403, body: { code: "link-required" } });
    expect((await call(routes.state.GET, guest, other.id)).status).toBe(404);
    expect((await call(routes.state.GET, guest, mine.id)).status).toBe(200);
    become(guest);
    await expect(resolveWorkspaceAccess(other.id, await resolveRequester())).rejects.toMatchObject({ code: "forbidden" });
  });

  it("is needed by signed-in people of other organizations, not by members", async () => {
    const meeting = await makeMeeting();
    expect(await join(browser(stranger), { meetingId: meeting.id })).toMatchObject({ body: { code: "link-required" } });
    expect((await call(routes.state.GET, browser(stranger), meeting.id)).status).toBe(404);
    expect(await join(browser(member), { meetingId: meeting.id })).toMatchObject({ status: 200, body: { participant: { role: "participant" } } });
    expect(await join(browser(stranger), { link: meeting.link })).toMatchObject({ status: 200 });
  });

  it("runs out a day after a one-off meeting, and a guest's own access after a day", async () => {
    const past = await makeMeeting({}, { scheduledStartUtc: new Date(Date.now() - 3 * 86_400_000) });
    await prisma.meetingRoom.update({ where: { id: past.roomId }, data: { status: "reserved" } });
    expect(await join(browser(), { link: past.link })).toMatchObject({ status: 403, body: { code: "expired" } });

    const meeting = await makeMeeting();
    const guest = browser();
    await join(guest, { link: meeting.link });
    await prisma.meetingGuestGrant.updateMany({ where: { meetingRecordId: meeting.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await join(guest, { meetingId: meeting.id })).toMatchObject({ body: { code: "link-required" } });
    expect((await call(routes.chat.POST, guest, meeting.id, { body: "Still here?" })).status).toBe(403);
    // The link itself still works, and gives a new day.
    expect((await join(guest, { link: meeting.link })).status).toBe(200);
  });

  it("keeps old links with the meeting's id working until it is replaced", async () => {
    const meeting = await makeMeeting({}, { guestAccess: { create: { idLinkOpen: true } } });
    expect((await join(browser(), { meetingId: meeting.id })).status).toBe(200);
    await manage(browser(host), meeting.id, { action: "reset-link" });
    expect(await join(browser(), { meetingId: meeting.id })).toMatchObject({ body: { code: "link-required" } });
  });

  it("moves on with a repeating meeting", async () => {
    const start = new Date(Math.floor(Date.now() / 60_000 - 10) * 60_000);
    const event = await prisma.calendarEvent.create({
      data: { ownerUserId: host.id, orgId, title: "Weekly", startUtc: start, endUtc: new Date(start.getTime() + 30 * 60_000), timeZone: "UTC", recurrenceFreq: "weekly", recurrenceInterval: 1 },
    });
    const meeting = await makeMeeting({}, { calendarEventId: event.id, scheduledStartUtc: start, guestAccess: { create: { invitedOnly: false } } });
    await endMeeting(meeting.roomId);
    const next = await prisma.meetingRecord.findFirstOrThrow({ where: { calendarEventId: event.id } });
    expect(next.id).not.toBe(meeting.id);
    expect(await linkTokenFor(next.id)).toBe(meeting.link);
    expect(await join(browser(), { link: meeting.link })).toMatchObject({ status: 200, body: { meeting: { id: next.id } } });
  });
});

describe("replacing the link", () => {
  it("stops the old one, sends waiting guests away and keeps people in the room", async () => {
    const meeting = await makeMeeting({ waitingRoomEnabled: true });
    const [inside, waiting] = [browser(), browser()];
    await join(inside, { link: meeting.link, displayName: "Inside" });
    const asked = await prisma.meetingAdmission.findFirstOrThrow({ where: { meetingRoomId: meeting.roomId } });
    await act(browser(host), meeting.id, { action: "admit", admissionId: asked.id });
    expect((await join(inside, { link: meeting.link })).status).toBe(200);
    expect(await join(waiting, { link: meeting.link, displayName: "Waiting" })).toMatchObject({ body: { waiting: true } });

    const fresh = await manage(browser(host), meeting.id, { action: "reset-link" });
    expect(fresh.status).toBe(200);
    expect(tokenIn(fresh.body.path)).not.toBe(meeting.link);
    expect(await join(browser(), { link: meeting.link })).toMatchObject({ body: { code: "link-required" } });
    expect(await join(waiting, { link: meeting.link })).toMatchObject({ body: { code: "link-required" } });
    // In the room: stays, and survives a reload.
    expect((await call(routes.state.GET, inside, meeting.id)).body.me.state).toBe("joined");
    expect((await join(inside, { link: meeting.link })).status).toBe(200);
    expect(await join(browser(), { link: tokenIn(fresh.body.path) })).toMatchObject({ body: { waiting: true } });
  });

  it("is for hosts: guests, members and strangers can't, and guests can't read it either", async () => {
    const meeting = await makeMeeting();
    const guest = browser();
    await join(guest, { link: meeting.link });
    for (const [by, status] of [[guest, 401], [browser(), 401], [browser(member), 403], [browser(stranger), 403]] as const) {
      expect((await manage(by, meeting.id, { action: "reset-link" })).status).toBe(status);
    }
    for (const by of [guest, browser(), browser(stranger)]) expect((await call(routes.access.GET, by, meeting.id)).status).toBe(404);
    expect((await call(routes.access.GET, browser(member), meeting.id, undefined, "?people=1")).status).toBe(403);
    expect(tokenIn((await call(routes.access.GET, browser(member), meeting.id)).body.path)).toBe(meeting.link);
  });

  it("gives two people who copy at once the same link", async () => {
    const meeting = await makeMeeting();
    await prisma.meetingLink.deleteMany({ where: { meetingRecordId: meeting.id } });
    const tokens = await Promise.all([1, 2, 3].map(() => linkTokenFor(meeting.id)));
    expect(new Set(tokens).size).toBe(1);
    expect(await prisma.meetingLink.count({ where: { meetingRecordId: meeting.id } })).toBe(1);
  });
});

describe("who may come in", () => {
  it("keeps guests out when the host says so, and drops the waiting ones", async () => {
    const meeting = await makeMeeting({ waitingRoomEnabled: true });
    const guest = browser();
    await join(guest, { link: meeting.link });
    await act(browser(host), meeting.id, { action: "settings", guestsAllowed: false });
    expect(await prisma.meetingAdmission.count({ where: { meetingRoomId: meeting.roomId } })).toBe(0);
    expect(await join(guest, { link: meeting.link })).toMatchObject({ body: { code: "guests-disallowed" } });
  });

  it("lets only invited people in when it is limited to them; a personal link still waits for the host", async () => {
    const meeting = await makeMeeting({}, { guestAccess: { create: { invitedOnly: true } } });
    expect(await join(browser(), { link: meeting.link })).toMatchObject({ body: { code: "invited-only" } });
    expect(await join(browser(member), { meetingId: meeting.id })).toMatchObject({ body: { code: "invited-only" } });

    const invite = await manage(browser(host), meeting.id, { action: "invite", email: stranger.email.toUpperCase() });
    const personal = tokenIn(invite.body.path);
    expect(personal).not.toBe(meeting.link);
    expect((await join(browser(stranger), { meetingId: meeting.id })).status).toBe(200);
    const guest = browser();
    expect(await join(guest, { link: personal })).toMatchObject({ body: { waiting: true } });
    const lists = await call(routes.access.GET, browser(host), meeting.id, undefined, "?people=1");
    expect(lists.body.invited).toEqual([expect.objectContaining({ email: stranger.email, from: "link", hasLink: true })]);

    await manage(browser(host), meeting.id, { action: "uninvite", email: stranger.email });
    expect(await join(guest, { link: personal })).toMatchObject({ body: { code: "link-required" } });
    expect((await call(routes.access.GET, browser(host), meeting.id, undefined, "?people=1")).body.invited).toEqual([]);
  });

  it("asks guests for the passcode, and stops guessing across addresses", async () => {
    const meeting = await makeMeeting({ passcodeHash: hashPassword("open-sesame") });
    const guest = browser();
    const asked = await join(guest, { link: meeting.link });
    expect(asked).toMatchObject({ body: { code: "passcode-required" } });
    expect(JSON.stringify(asked.body)).not.toContain("Secret plans");
    expect(await join(guest, { link: meeting.link, passcode: "wrong" })).toMatchObject({ body: { code: "passcode-invalid" } });
    expect((await join(guest, { link: meeting.link, passcode: "open-sesame" })).status).toBe(200);
  });

  it("limits guesses from one address", async () => {
    const meeting = await makeMeeting({ passcodeHash: hashPassword("open-sesame") });
    become(browser());
    const codes: string[] = [];
    for (let i = 0; i < 11; i++) {
      const response = await routes.join.POST(new Request("http://test/", { method: "POST", headers: { "x-forwarded-for": "10.9.9.9" }, body: JSON.stringify({ link: meeting.link, passcode: `guess-${i}` }) }));
      codes.push((await response.json()).code);
    }
    expect(codes.slice(0, 10)).toEqual(Array(10).fill("passcode-invalid"));
    expect(codes[10]).toBe("rate-limited");
  });

  it("holds guests in the waiting room until the host decides", async () => {
    const meeting = await makeMeeting({ waitingRoomEnabled: true });
    const [yes, no] = [browser(), browser()];
    await join(yes, { link: meeting.link, displayName: "Yes" });
    await join(no, { link: meeting.link, displayName: "No" });
    expect((await call(routes.state.GET, yes, meeting.id)).body.me.state).toBe("waiting");
    const queue = await prisma.meetingAdmission.findMany({ where: { meetingRoomId: meeting.roomId } });
    const idOf = (name: string) => queue.find((item) => item.name === name)!.id;
    // Guests don't let themselves in.
    expect((await act(yes, meeting.id, { action: "admit", admissionId: idOf("Yes") })).status).toBe(401);
    await act(browser(host), meeting.id, { action: "admit", admissionId: idOf("Yes") });
    await act(browser(host), meeting.id, { action: "deny", admissionId: idOf("No") });
    expect((await join(yes, { link: meeting.link })).status).toBe(200);
    expect(await join(no, { link: meeting.link })).toMatchObject({ body: { code: "denied" } });
  });

  it("lets nobody new into a locked meeting", async () => {
    const meeting = await makeMeeting();
    await act(browser(host), meeting.id, { action: "lock" });
    expect(await join(browser(), { link: meeting.link })).toMatchObject({ body: { code: "locked" } });
  });
});

describe("a guest in the meeting", () => {
  it("can do nothing that belongs to hosts, whatever their browser sends", async () => {
    const meeting = await makeMeeting();
    const guest = browser();
    const { body } = await join(guest, { link: meeting.link });
    const target = { participantId: body.participant.id };
    const actions = [
      { action: "admit-all" }, { action: "mute-all" }, { action: "mute", ...target }, { action: "remove", ...target }, { action: "promote", ...target },
      { action: "lock" }, { action: "transcript-start" }, { action: "settings", guestsAllowed: true, waitingRoomEnabled: false }, { action: "end" }, { action: "reopen" },
    ];
    for (const action of actions) expect((await act(guest, meeting.id, action)).status, action.action).toBe(401);
    // Not even with a co-host's role in the row: a guest has nobody to answer for it.
    await prisma.meetingParticipant.update({ where: { id: body.participant.id }, data: { role: "cohost" } });
    expect((await act(guest, meeting.id, { action: "mute-all" })).status).toBe(401);
  });

  it("reads no transcript, no recordings and none of the meeting's papers", async () => {
    const meeting = await makeMeeting();
    const guest = browser();
    await join(guest, { link: meeting.link });
    for (const handler of [routes.transcript.GET, routes.recordings.GET] as Handler[]) expect((await call(handler, guest, meeting.id)).status).toBe(403);
    become(guest);
    expect(await resolveWorkspaceAccess(meeting.id, await resolveRequester())).toMatchObject({ isGuest: true, canSeeInternal: false });
  });

  it("learns nothing about earlier meetings, invited people or addresses from the workspace", async () => {
    const series = await prisma.meetingSeries.create({ data: { title: "Board", ownerId: host.id } });
    const earlier = await makeMeeting({}, { title: "Earlier secret", seriesId: series.id, scheduledStartUtc: new Date(Date.now() - 7 * 86_400_000), status: "completed", outcome: { create: { summary: "We will sell" } } });
    const meeting = await makeMeeting({}, { seriesId: series.id, invitations: { create: [{ email: stranger.email, invitedByUserId: host.id }] } });
    const guest = browser();
    await join(guest, { link: meeting.link });
    const passport = await call(routes.passport.GET, guest, meeting.id);
    expect(passport.status).toBe(200);
    const said = JSON.stringify(passport.body);
    for (const secret of ["Earlier secret", "We will sell", earlier.id, stranger.id, "Guest Stranger", "@"]) expect(said).not.toContain(secret);
    // The host does get them: the check looks in the right place.
    expect(JSON.stringify((await call(routes.passport.GET, browser(host), meeting.id)).body)).toContain("We will sell");
    expect((await call(routes.passport.GET, guest, earlier.id)).status).toBe(403);
  });

  it("follows the rules for sharing and writing", async () => {
    const meeting = await makeMeeting({ screenSharePolicy: "members", chatPolicy: "members" });
    const guest = browser();
    const joined = await join(guest, { link: meeting.link });
    expect(joined.body.participant.canShareScreen).toBe(false);
    expect(JSON.parse(joined.body.token).canShareScreen).toBe(false);
    const write = (by: Browser) => call(routes.chat.POST, by, meeting.id, { body: "Hello" });
    expect((await write(guest)).status).toBe(403);
    const inside = browser(member);
    expect((await join(inside, { meetingId: meeting.id })).body.participant.canShareScreen).toBe(true);
    expect((await write(inside)).status).toBe(200);
    await act(browser(host), meeting.id, { action: "settings", chatPolicy: "everyone" });
    expect((await write(guest)).status).toBe(200);
  });

  it("is out at once when removed, and stays out with a media token that is still valid", async () => {
    const meeting = await makeMeeting();
    const guest = browser();
    const { body } = await join(guest, { link: meeting.link });
    await act(browser(host), meeting.id, { action: "remove", participantId: body.participant.id });
    const identity = `p_${body.participant.id}`;
    expect(media.removed).toEqual([identity]);
    expect(await join(guest, { link: meeting.link })).toMatchObject({ body: { code: "removed" } });
    expect((await call(routes.state.GET, guest, meeting.id)).body.me.state).toBe("removed");
    become(guest);
    await expect(resolveWorkspaceAccess(meeting.id, await resolveRequester())).rejects.toMatchObject({ code: "forbidden" });

    media.webhook = { event: "participant_joined", room: { name: `mtg_guest_${number}` }, participant: { identity, sid: "PA_1", joinedAt: 1 } };
    await routes.webhook.POST(new Request("http://test/", { method: "POST", body: "{}" }));
    expect(media.removed).toEqual([identity, identity]);
    expect((await prisma.meetingParticipant.findUniqueOrThrow({ where: { id: body.participant.id } })).leftAt).not.toBeNull();
  });

  it("can't come back once the host ended it", async () => {
    const meeting = await makeMeeting();
    const guest = browser();
    await join(guest, { link: meeting.link });
    await act(browser(host), meeting.id, { action: "end" });
    expect(await join(guest, { link: meeting.link })).toMatchObject({ body: { code: "ended" } });
  });
});

describe("the database", () => {
  it("gives browser roles nothing, by row security and by missing rights", async () => {
    const meeting = await makeMeeting({}, { guestAccess: { create: {} } });
    await join(browser(), { link: meeting.link });
    const sql = readFileSync("prisma/migrations/20261224200000_guest_meetings/migration.sql", "utf8");
    const guards = sql.slice(sql.indexOf("-- Browser roles get nothing")).split(/;\s*\n/).map((line) => line.replace(/^--.*$/gm, "").trim()).filter(Boolean);
    expect(guards).toHaveLength(4);
    const [{ schema }] = await prisma.$queryRaw<[{ schema: string }]>`SELECT current_schema() AS schema`;
    expect(schema).toMatch(/^test_/);
    const tables = ["MeetingGuestAccess", "MeetingLink", "MeetingGuestGrant"];
    for (const table of tables) await prisma.$executeRawUnsafe(`GRANT ALL ON "${table}" TO anon, authenticated`);
    await prisma.$executeRawUnsafe(`GRANT USAGE ON SCHEMA "${schema}" TO anon, authenticated`);
    const read = (role: string, table: string) =>
      prisma.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        return (await tx.$queryRawUnsafe<unknown[]>(`SELECT * FROM "${table}"`)).length;
      }, { timeout: 30_000, maxWait: 30_000 });
    // Without the migration's rules they could read it: the check itself works.
    expect(await read("anon", "MeetingLink")).toBeGreaterThan(0);
    for (const statement of guards.slice(0, 3)) await prisma.$executeRawUnsafe(statement);
    for (const role of ["anon", "authenticated"]) for (const table of tables) expect(await read(role, table), `${role} ${table}`).toBe(0);
    await prisma.$executeRawUnsafe(guards[3]!.replace(/;$/, ""));
    for (const role of ["anon", "authenticated"]) for (const table of tables) await expect(read(role, table), `${role} ${table}`).rejects.toThrow(/permission denied/);
  });
});
