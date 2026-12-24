/** What the live meeting's endpoints allow and refuse, called as different people, against a real database. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

process.env.APP_ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
const who = vi.hoisted(() => ({ user: null as { id: string; email: string; name: string } | null, cookie: undefined as string | undefined }));
const signals = vi.hoisted(() => [] as { kind: string; [key: string]: unknown }[]);
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => who.user, getSessionClaims: async () => (who.user ? { sub: who.user.id } : null) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (who.cookie ? { value: who.cookie } : undefined), set: () => undefined }), headers: async () => new Headers() }));
vi.mock("@/lib/server/meetings/livekit", async (original) => ({
  ...(await original<object>()),
  livekitConfigured: () => true,
  ensureProviderRoom: async () => ({ startedAtMs: 1 }),
  mintAccessToken: async (grant: object) => `token:${JSON.stringify(grant)}`,
  mediaUrl: () => "ws://test",
  sendSignal: async (_room: string, signal: { kind: string }) => void signals.push(signal),
}));

const { prisma } = await import("@/lib/server/db");
const { verifyPassword } = await import("@/lib/server/crypto");
const { encodeGuestCookie } = await import("@/lib/server/meetings/guest-identity");
const { endMeeting, reopenMeeting } = await import("@/lib/server/meetings/lifecycle");
const { isTranscribed } = await import("@/lib/server/meetings/authorization");
const { makePerson } = await import("./calendar-fixtures");
const { loadHub } = await import("@/lib/server/meetings/hub");
const routes = {
  create: await import("@/app/api/meetings/route"),
  join: await import("@/app/api/meetings/join/route"),
  captions: await import("@/app/api/meetings/[id]/captions/route"),
  chat: await import("@/app/api/meetings/[id]/chat/route"),
  host: await import("@/app/api/meetings/[id]/host/route"),
  photos: await import("@/app/api/meetings/[id]/photos/route"),
  transcript: await import("@/app/api/meetings/[id]/transcript/route"),
};

type Person = Awaited<ReturnType<typeof makePerson>>;
type Actor = Person | "guest" | null;
type Handler = (request: Request, context: { params: Promise<{ id: string }> }) => Promise<Response>;
let host: Person, member: Person, stranger: Person;
let meeting: { id: string; roomId: string };
let number = 0;

function as(actor: Actor) {
  who.user = actor && actor !== "guest" ? { id: actor.id, email: actor.email, name: "Test Person" } : null;
  who.cookie = actor === "guest" ? encodeGuestCookie({ guestKey: `g_live_${number}`, name: "Gina" }) : undefined;
}
async function call(handler: Handler, actor: Actor, body?: object) {
  as(actor);
  const init = body ? { method: "POST", body: JSON.stringify(body) } : undefined;
  const response = await handler(new Request("http://test/", init), { params: Promise.resolve({ id: meeting.id }) });
  return { status: response.status, body: (await response.json()) as Record<string, never> & { ok: boolean } };
}
const act = (actor: Actor, body: object) => call(routes.host.POST, actor, body);
const say = (actor: Actor, text: string, final = true) => call(routes.captions.POST, actor, { id: crypto.randomUUID(), text, final });
const seat = (more: Record<string, unknown>) => prisma.meetingParticipant.create({ data: { meetingRoomId: meeting.roomId, name: "Someone", role: "participant", joinedAt: new Date(), ...more } });

beforeAll(async () => {
  [host, member, stranger] = await Promise.all([makePerson("Live Host"), makePerson("Live Member"), makePerson("Live Stranger")]);
});
beforeEach(async () => {
  number += 1;
  signals.length = 0;
  const { organizationId } = await prisma.membership.findFirstOrThrow({ where: { userId: host.id } });
  const record = await prisma.meetingRecord.create({
    data: {
      userId: host.id, organizationId, title: "Live", origin: "scheduled", status: "scheduled", scheduledStartUtc: new Date(),
      accessPolicy: { create: { waitingRoomEnabled: false } },
      // Joined by id here; links have tests of their own.
      guestAccess: { create: { idLinkOpen: true } },
      room: { create: { providerRoomId: `mtg_live_${number}`, status: "active" } },
    },
    include: { room: true },
  });
  meeting = { id: record.id, roomId: record.room!.id };
});

describe("joining", () => {
  const join = async (actor: Actor) => {
    as(actor);
    const response = await routes.join.POST(new Request("http://test/", { method: "POST", body: JSON.stringify({ meetingId: meeting.id }) }));
    return { status: response.status, body: await response.json() };
  };

  it("gives each person one seat, one open session and their own role", async () => {
    const first = await join(host);
    const again = await join(host);
    const other = await join(member);
    expect(first.body.participant.role).toBe("host");
    expect(again.body.participant.id).toBe(first.body.participant.id);
    expect(other.body.participant.role).toBe("participant");
    const sessions = await prisma.meetingSession.findMany({ where: { participantId: first.body.participant.id } });
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((session) => session.leftAt === null)).toHaveLength(1);
  });

  it("mints nothing for somebody who was removed", async () => {
    await seat({ userId: member.id, removedAt: new Date() });
    const refused = await join(member);
    expect(refused).toMatchObject({ status: 403, body: { code: "removed" } });
    expect(refused.body.token).toBeUndefined();
  });
});

describe("transcript", () => {
  it("is started by hosts only, and nothing is written down before", async () => {
    await Promise.all([seat({ userId: host.id, role: "host" }), seat({ userId: member.id })]);
    expect((await say(member, "Too early")).status).toBe(409);
    expect((await act(member, { action: "transcript-start" })).status).toBe(403);
    expect((await act(stranger, { action: "transcript-start" })).status).toBe(403);
    expect((await act(host, { action: "transcript-start" })).status).toBe(200);
    expect(signals).toContainEqual(expect.objectContaining({ kind: "transcript", active: true }));

    expect((await say(member, "Growing", false)).status).toBe(200);
    expect((await say(member, "A whole sentence.")).status).toBe(200);
    // Only whole sentences are kept, under the speaker's own name.
    const lines = await prisma.meetingTranscript.findMany({ where: { meetingRoomId: meeting.roomId }, include: { participant: true } });
    expect(lines.map((line) => [line.text, line.participant?.userId])).toEqual([["A whole sentence.", member.id]]);
    expect(signals.filter((signal) => signal.kind === "caption")).toHaveLength(2);

    await act(host, { action: "transcript-stop" });
    expect((await say(member, "After the end")).status).toBe(409);
  });

  it("takes no words from people who aren't in the room", async () => {
    await act(host, { action: "transcript-start" });
    await Promise.all([seat({ userId: member.id, leftAt: new Date() }), seat({ guestKey: `g_live_${number}`, role: "guest", removedAt: new Date() })]);
    for (const actor of [stranger, member, "guest", null] as Actor[]) expect((await say(actor, "Hello")).status).toBe(403);
    expect(await prisma.meetingTranscript.count({ where: { meetingRoomId: meeting.roomId } })).toBe(0);
  });

  it("is read by the host and members who took part, not by guests or invited people", async () => {
    const speaker = await seat({ userId: member.id, name: "Mina" });
    await Promise.all([
      seat({ guestKey: `g_live_${number}`, role: "guest" }),
      prisma.meetingTranscript.create({ data: { meetingRoomId: meeting.roomId, participantId: speaker.id, offsetMs: 5n, text: "Words" } }),
    ]);
    expect((await call(routes.transcript.GET, host)).body.transcript).toEqual([expect.objectContaining({ text: "Words", speaker: "Mina" })]);
    expect((await call(routes.transcript.GET, member)).status).toBe(200);
    for (const actor of [stranger, "guest", null] as Actor[]) expect((await call(routes.transcript.GET, actor)).status).toBe(403);
  });

  it("doesn't go on by itself when the meeting is opened again", async () => {
    await act(host, { action: "transcript-start" });
    expect(await isTranscribed(meeting.roomId)).toBe(true);
    await endMeeting(meeting.roomId);
    await reopenMeeting(meeting.roomId);
    expect(await isTranscribed(meeting.roomId)).toBe(false);
  });
});

describe("access rules", () => {
  it("lets only whoever answers for the meeting change the passcode, and never shows it", async () => {
    await seat({ userId: member.id, role: "cohost" });
    expect((await act(member, { action: "settings", waitingRoomEnabled: true })).status).toBe(200);
    expect((await act(member, { action: "settings", passcode: "mine now" })).status).toBe(403);
    expect((await act(host, { action: "settings", passcode: "open sesame" })).status).toBe(200);
    const policy = await prisma.meetingAccessPolicy.findFirstOrThrow({ where: { meetingRecordId: meeting.id } });
    expect(verifyPassword("open sesame", policy.passcodeHash!)).toBe(true);
    const shown = await call(routes.host.GET, host);
    expect(shown.body.hasPasscode).toBe(true);
    expect(JSON.stringify(shown.body)).not.toContain(policy.passcodeHash!);
    const log = await prisma.meetingAuditEvent.findMany({ where: { meetingRoomId: meeting.roomId } });
    expect(JSON.stringify(log)).not.toMatch(/open sesame|mine now/);
    expect(JSON.stringify(log)).not.toContain(policy.passcodeHash!);
    await act(host, { action: "settings", passcode: null });
    expect((await prisma.meetingAccessPolicy.findFirstOrThrow({ where: { meetingRecordId: meeting.id } })).passcodeHash).toBeNull();
  });

  it("opens a room for the organizer to set rules, and for nobody else", async () => {
    await prisma.meetingRoom.delete({ where: { id: meeting.roomId } });
    expect((await call(routes.host.GET, stranger)).status).toBe(404);
    expect(await prisma.meetingRoom.count({ where: { meetingRecordId: meeting.id } })).toBe(0);
    expect((await call(routes.host.GET, host)).status).toBe(200);
  });
});

describe("files in the chat", () => {
  const file = (more: Record<string, unknown> = {}) =>
    prisma.meetingDocument.create({ data: { meetingRecordId: meeting.id, kind: "upload", name: "Plan.pdf", mimeType: "application/pdf", accessLevel: "participants", uploadedById: member.id, uploaderName: "Mina", url: "", ...more } });
  const send = (actor: Actor, documentId: string, body = "") => call(routes.chat.POST, actor, { body, documentId });

  it("sends the sender's own upload, and nobody else's", async () => {
    await Promise.all([seat({ userId: member.id }), seat({ userId: stranger.id })]);
    const [mine, hosts] = await Promise.all([file(), file({ accessLevel: "hosts", name: "Secret.pdf" })]);
    expect((await send(member, mine.id)).status).toBe(200);
    const refused = await send(stranger, mine.id, "Look");
    expect(refused.status).toBe(404);
    const secret = await send(member, hosts.id);
    expect(secret.status).toBe(404);
    expect(JSON.stringify(secret.body)).not.toContain("Secret");
    const list = await call(routes.chat.GET, member);
    expect(list.body.messages).toEqual([expect.objectContaining({ body: "Plan.pdf", document: expect.objectContaining({ id: mine.id, name: "Plan.pdf" }) })]);
  });

  it("forgets the file once it is limited to hosts", async () => {
    await seat({ userId: member.id });
    const mine = await file();
    await send(member, mine.id, "The plan");
    await prisma.meetingDocument.update({ where: { id: mine.id }, data: { accessLevel: "hosts" } });
    const list = await call(routes.chat.GET, member);
    expect(list.body.messages![0]).toMatchObject({ body: "The plan" });
    expect(list.body.messages![0]).not.toHaveProperty("document");
  });
});

describe("photos", () => {
  it("gives guests none and strangers no answer", async () => {
    await Promise.all([seat({ userId: member.id }), seat({ guestKey: `g_live_${number}`, role: "guest" })]);
    expect((await call(routes.photos.GET, "guest")).body).toEqual({ ok: true, photos: {}, people: {} });
    expect((await call(routes.photos.GET, stranger)).status).toBe(403);
    const mine = await call(routes.photos.GET, member);
    expect(mine.status).toBe(200);
    // Oneself and whoever took part at the same time, by username; no account's id.
    expect(Object.values((mine.body as unknown as { people: Record<string, string> }).people)).toEqual([expect.stringMatching(/^@live\.member/)]);
    expect(JSON.stringify(mine.body)).not.toContain(member.id);
  });
});

describe("planning with people", () => {
  const plan = async (guests: object[]) => {
    as(host);
    const response = await routes.create.POST(
      new Request("http://test/", { method: "POST", body: JSON.stringify({ title: `Planned ${number}`, startUtc: new Date(Date.now() + (number + 24) * 3_600_000).toISOString(), guests }) }),
    );
    return { status: response.status, body: await response.json() };
  };

  it("puts the meeting in front of the invited person, to answer, and says when no mail went out", async () => {
    const planned = await plan([{ emailAddress: member.email.toUpperCase(), role: "required" }]);
    expect(planned.status).toBe(200);
    expect(planned.body.warnings.join(" ")).toContain("Connect a mailbox");
    const { organizationId } = await prisma.membership.findFirstOrThrow({ where: { userId: member.id } });
    const hub = JSON.stringify(await loadHub(member, organizationId));
    expect(hub).toContain(planned.body.meeting.id);
    expect(hub).toContain('"answered":false');
    const other = await prisma.membership.findFirstOrThrow({ where: { userId: stranger.id } });
    expect(JSON.stringify(await loadHub(stranger, other.organizationId))).not.toContain(planned.body.meeting.id);
  });

  it("refuses an address that isn't one", async () => {
    expect((await plan([{ emailAddress: "nobody", role: "required" }])).status).toBe(400);
  });
});

describe("starting now", () => {
  const start = async (person: Person, body: object = {}) => {
    as(person);
    const response = await routes.create.POST(new Request("http://test/", { method: "POST", body: JSON.stringify(body) }));
    return ((await response.json()) as { meeting: { id: string } }).meeting.id;
  };

  it("offers the same empty meeting again, and a new one once somebody has been in it", async () => {
    const first = await start(host);
    expect(await start(host)).toBe(first);
    expect(await start(member)).not.toBe(first);
    expect(await start(host, { title: "Budget" })).not.toBe(first);
    const room = await prisma.meetingRoom.findUniqueOrThrow({ where: { meetingRecordId: first }, select: { id: true } });
    await prisma.meetingParticipant.create({ data: { meetingRoomId: room.id, userId: host.id, name: "Host", role: "host" } });
    expect(await start(host)).not.toBe(first);
  });
});
