/** Joining, presence, collaboration and endings against a real database. */
import { beforeAll, describe, expect, it, vi } from "vitest";

// Configured, but nobody answers: the provider being away must not break records.
vi.hoisted(() => {
  process.env.LIVEKIT_URL = "http://127.0.0.1:1";
  process.env.LIVEKIT_API_KEY = "test";
  process.env.LIVEKIT_API_SECRET = "test-secret-with-at-least-32-characters";
});

import { prisma } from "@/lib/server/db";
import { hashPassword } from "@/lib/server/crypto";
import { evaluateJoin, loadMeetingContext, type Requester } from "@/lib/server/meetings/authorization";
import { endMeeting, participantConnected, participantLeft } from "@/lib/server/meetings/lifecycle";
import { resolveWorkspaceAccess } from "@/lib/server/meetings/workspace-access";
import { applyWorkspaceOp } from "@/lib/server/meetings/workspace-ops";
import { ensureWorkspaceScaffolding } from "@/lib/server/meetings/workspace-state";
import { workspaceOpSchema, type WorkspaceOpInput } from "@/lib/workspace/protocol";
import { at, makePerson } from "./calendar-fixtures";

type Person = Awaited<ReturnType<typeof makePerson>>;
let host: Person;
let member: Person;
let orgId: string;
let sequence = 0;

const asUser = (person: Person, name: string) => ({ userId: person.id, guestKey: null, name, user: { id: person.id, email: person.email, name } }) as unknown as Requester;
const asGuest = (guestKey: string): Requester => ({ userId: null, guestKey, name: "Gina", user: null });

async function makeMeeting(policy: { waitingRoomEnabled?: boolean; passcodeHash?: string; guestsAllowed?: boolean } = {}, extra: Record<string, unknown> = {}) {
  sequence += 1;
  const record = await prisma.meetingRecord.create({
    data: {
      userId: host.id,
      organizationId: orgId,
      title: "Review",
      origin: "scheduled",
      status: "scheduled",
      scheduledStartUtc: at(1, 10),
      ...extra,
      accessPolicy: { create: { waitingRoomEnabled: false, ...policy } },
      // Joined by id here; links have tests of their own.
      guestAccess: { create: { idLinkOpen: true } },
      room: { create: { providerRoomId: `mtg_test_${sequence}`, status: "active" } },
    },
    include: { room: true },
  });
  return { id: record.id, roomId: record.room!.id };
}
const seat = (roomId: string, who: { userId?: string; guestKey?: string }, role = "participant", more: Record<string, unknown> = {}) =>
  prisma.meetingParticipant.create({ data: { meetingRoomId: roomId, name: "Someone", role, joinedAt: new Date(), ...who, ...more } });
const join = async (id: string, who: Requester, passcode?: string) => evaluateJoin((await loadMeetingContext(id))!, who, passcode, false);
const run = async (id: string, who: Requester, op: WorkspaceOpInput) => applyWorkspaceOp(id, await resolveWorkspaceAccess(id, who), workspaceOpSchema.parse(op));
const idOf = (outcome: Awaited<ReturnType<typeof run>>, key: string) => (outcome as { result: Record<string, { id: string; version: number }> }).result[key]!;

beforeAll(async () => {
  [host, member] = await Promise.all([makePerson("Host"), makePerson("Member")]);
  orgId = (await prisma.membership.findFirstOrThrow({ where: { userId: host.id } })).organizationId;
});

describe("joining", () => {
  it("applies passcode, waiting room and guest rules", async () => {
    const [open, code, waiting, closed] = await Promise.all([
      makeMeeting(),
      makeMeeting({ passcodeHash: hashPassword("open-sesame") }),
      makeMeeting({ waitingRoomEnabled: true }),
      makeMeeting({ guestsAllowed: false }),
    ]);
    const guest = asGuest("g_1");
    expect(await join(open.id, guest)).toMatchObject({ allowed: true });
    expect(await join(code.id, guest)).toMatchObject({ reason: "passcode-required" });
    expect(await join(code.id, guest, "guess")).toMatchObject({ reason: "passcode-invalid" });
    expect(await join(code.id, guest, "open-sesame")).toMatchObject({ allowed: true });
    expect(await join(waiting.id, guest)).toMatchObject({ reason: "waiting-room" });
    expect(await join(closed.id, guest)).toMatchObject({ reason: "guests-disallowed" });
    expect(await join(closed.id, asUser(member, "Member"))).toMatchObject({ allowed: true });
  });

  it("lets a dropped person back in, but not a removed one", async () => {
    const meeting = await makeMeeting({ waitingRoomEnabled: true });
    await Promise.all([
      seat(meeting.roomId, { guestKey: "g_back" }, "guest", { leftAt: new Date() }),
      seat(meeting.roomId, { guestKey: "g_out" }, "guest", { leftAt: new Date(), removedAt: new Date() }),
    ]);
    expect(await join(meeting.id, asGuest("g_back"))).toMatchObject({ allowed: true });
    expect(await join(meeting.id, asGuest("g_out"))).toMatchObject({ reason: "removed" });
    await expect(resolveWorkspaceAccess(meeting.id, asGuest("g_out"))).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("presence", () => {
  it("follows the media server after a late goodbye", async () => {
    const meeting = await makeMeeting();
    const [here, out] = await Promise.all([seat(meeting.roomId, { userId: member.id }), seat(meeting.roomId, { guestKey: "g_x" }, "guest", { removedAt: new Date(), leftAt: new Date() })]);
    await participantLeft(here.id);
    expect((await prisma.meetingParticipant.findUniqueOrThrow({ where: { id: here.id } })).leftAt).not.toBeNull();
    await Promise.all([participantConnected(here.id), participantConnected(out.id)]);
    expect((await prisma.meetingParticipant.findUniqueOrThrow({ where: { id: here.id } })).leftAt).toBeNull();
    // Removed is final, whatever a connection says.
    expect((await prisma.meetingParticipant.findUniqueOrThrow({ where: { id: out.id } })).leftAt).not.toBeNull();
  });
});

describe("workspace", () => {
  it("keeps strangers out and guests in only while they are there", async () => {
    const meeting = await makeMeeting();
    await expect(resolveWorkspaceAccess(meeting.id, asUser(member, "Member"))).rejects.toMatchObject({ code: "forbidden" });
    const guest = await seat(meeting.roomId, { guestKey: "g_in" }, "guest");
    expect(await resolveWorkspaceAccess(meeting.id, asGuest("g_in"))).toMatchObject({ isGuest: true, canSeeInternal: false });
    await participantLeft(guest.id);
    await expect(resolveWorkspaceAccess(meeting.id, asGuest("g_in"))).rejects.toMatchObject({ code: "forbidden" });
  });

  it("never loses a note to a simultaneous edit", async () => {
    const meeting = await makeMeeting();
    await Promise.all([seat(meeting.roomId, { userId: member.id }), ensureWorkspaceScaffolding(meeting.id)]);
    const [a, b] = [asUser(host, "Host"), asUser(member, "Member")];
    const made = idOf(await run(meeting.id, a, { type: "notes.blockUpsert", docVisibility: "shared", block: { blockType: "paragraph", text: "One" } }), "block");
    const change = (who: Requester, text: string) =>
      run(meeting.id, who, { type: "notes.blockUpsert", docVisibility: "shared", block: { id: made.id, blockType: "paragraph", text, baseVersion: made.version } });
    const results = await Promise.all([change(a, "Host's"), change(b, "Member's")]);
    expect(results.filter((item) => item.ok)).toHaveLength(1);
    expect(results.find((item) => !item.ok)).toMatchObject({ code: "conflict" });
  });

  it("records an approval only from someone who may give it", async () => {
    const meeting = await makeMeeting();
    await seat(meeting.roomId, { userId: member.id });
    const proposer = asUser(member, "Member");
    const decision = idOf(await run(meeting.id, proposer, { type: "decision.propose", title: "Ship", requiresApproval: true }), "decision");
    expect(await run(meeting.id, proposer, { type: "decision.approve", decisionId: decision.id, action: "approve" })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await run(meeting.id, asUser(host, "Host"), { type: "decision.approve", decisionId: decision.id, action: "approve", note: "Yes" })).toMatchObject({ ok: true });
    const stored = await prisma.meetingDecision.findUniqueOrThrow({ where: { id: decision.id }, include: { approvals: true } });
    expect(stored).toMatchObject({ status: "approved", approvals: [{ action: "approve", note: "Yes" }] });
  });

  it("counts one vote per person, however often they vote", async () => {
    const meeting = await makeMeeting();
    await seat(meeting.roomId, { userId: member.id });
    const [a, b] = [asUser(host, "Host"), asUser(member, "Member")];
    const poll = idOf(await run(meeting.id, a, { type: "poll.create", question: "Ok?", kind: "yesno" }), "poll");
    const vote = (who: Requester, optionId: string) => run(meeting.id, who, { type: "poll.vote", pollId: poll.id, optionId });
    await Promise.all([vote(a, "yes"), vote(b, "yes")]);
    await vote(b, "no");
    expect((await prisma.meetingPoll.findUniqueOrThrow({ where: { id: poll.id }, include: { votes: true } })).votes.map((item) => item.optionId).sort()).toEqual(["no", "yes"]);
  });
});

describe("ending", () => {
  it("opens the next occurrence once, with its agenda and rules", async () => {
    const start = new Date(Math.floor(Date.now() / 60_000 - 10) * 60_000);
    const event = await prisma.calendarEvent.create({
      data: {
        ownerUserId: host.id,
        orgId,
        title: "Weekly",
        startUtc: start,
        endUtc: new Date(start.getTime() + 30 * 60_000),
        timeZone: "UTC",
        recurrenceFreq: "weekly",
        recurrenceInterval: 1,
      },
    });
    const meeting = await makeMeeting({ guestsAllowed: false }, { calendarEventId: event.id, scheduledStartUtc: start, agendaJson: JSON.stringify(["Numbers"]) });
    await Promise.all([endMeeting(meeting.roomId), endMeeting(meeting.roomId)]);
    const held = await prisma.meetingRecord.findUniqueOrThrow({ where: { id: meeting.id }, include: { room: true } });
    expect(held).toMatchObject({ status: "completed", occurrenceIndex: 1, calendarEventId: null, room: { status: "ended" } });
    const next = await prisma.meetingRecord.findMany({ where: { calendarEventId: event.id }, include: { accessPolicy: true } });
    expect(next).toHaveLength(1);
    expect(next[0]).toMatchObject({ status: "scheduled", occurrenceIndex: 2, agendaJson: JSON.stringify(["Numbers"]), accessPolicy: { guestsAllowed: false } });
    expect(next[0]!.scheduledStartUtc!.getTime() - start.getTime()).toBe(7 * 86_400_000);
    expect(await join(meeting.id, asUser(member, "Member"))).toMatchObject({ reason: "ended" });
  });

  it("only empties a personal room", async () => {
    const meeting = await makeMeeting({}, { origin: "personal", scheduledStartUtc: null });
    await seat(meeting.roomId, { guestKey: "g_p" }, "guest");
    await endMeeting(meeting.roomId);
    const record = await prisma.meetingRecord.findUniqueOrThrow({ where: { id: meeting.id }, include: { room: { include: { participants: true } } } });
    expect(record).toMatchObject({ status: "scheduled", room: { status: "reserved" } });
    expect(record.room!.participants.every((person) => person.leftAt)).toBe(true);
  });
});
