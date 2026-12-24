import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/server/db";
import type { Requester } from "@/lib/server/meetings/authorization";
import { makePerson } from "./calendar-fixtures";

/** Preferences, rules of an organization, suspension and the notices people chose. The database is real. */

type Person = Awaited<ReturnType<typeof makePerson>>;
vi.hoisted(() => {
  process.env.LIVEKIT_URL = "http://127.0.0.1:9";
  process.env.LIVEKIT_API_KEY = "test";
  process.env.LIVEKIT_API_SECRET = "test-secret-test-secret-test-secret";
});
let session: { id: string; email: string; name: string; emailVerifiedAt: Date } | null = null;
let active: string | undefined;
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => (active ? { value: active } : undefined), set: () => undefined }), headers: async () => new Headers() }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session, getSessionClaims: async () => (session ? { sub: session.id } : null) }));

const { getPreferences, savePreferences, getNoticePrefs } = await import("@/lib/server/settings/preferences");
const { saveOrgPolicy, getOrgPolicy, readOrgPolicy } = await import("@/lib/server/settings/org-policy");
const { getOrgProfile, saveOrgProfile } = await import("@/lib/server/settings/organization");
const { notifyPeople, securityNotice } = await import("@/lib/server/settings/notices");
const { getSchedule, saveSchedule } = await import("@/lib/server/settings/schedule");
const { exportAccount, whatLeavingMeans } = await import("@/lib/server/settings/account");
const { ensureMeetingRoom, evaluateJoin, loadMeetingContext } = await import("@/lib/server/meetings/authorization");
const gateway = await import("@/lib/server/ai/gateway");
const orgs = await import("@/lib/server/orgs/service");
const policyRoute = await import("@/app/api/orgs/[id]/policy/route");
const preferencesRoute = await import("@/app/api/settings/preferences/route");
const suspendedRoute = await import("@/app/api/orgs/[id]/suspended/route");

const signIn = (person: Person | null, name = "") => {
  session = person && { id: person.id, email: person.email, name, emailVerifiedAt: new Date() };
};
const patch = (body: object) => new Request("http://localhost/api", { method: "PATCH", body: JSON.stringify(body), headers: { "Content-Type": "application/json", origin: "http://localhost", host: "localhost" } });
const params = (id: string) => ({ params: Promise.resolve({ id }) });

let owner: Person, member: Person, stranger: Person;
let org = "";
beforeEach(async () => {
  active = undefined;
  [owner, stranger] = await Promise.all([makePerson("Olu Owner"), makePerson("Sam Stranger")]);
  const made = await orgs.createOrganization(owner.id, "Settings Org");
  if (!made.ok) throw new Error(made.message);
  org = made.data.id;
  member = await makePerson("Mia Member", { organizationId: org });
  signIn(null);
});

describe("preferences of an account", () => {
  it("merge, persist and stay with their owner", async () => {
    expect((await getPreferences(member.id)).saved).toBe(false);
    await savePreferences(member.id, { theme: "dark", meeting: { mic: false } });
    await savePreferences(member.id, { meeting: { camera: false }, notifications: { mail: { push: false } } });
    const { saved, preferences } = await getPreferences(member.id);
    expect(saved).toBe(true);
    expect(preferences).toMatchObject({ theme: "dark", meeting: { mic: false, camera: false, captions: true } });
    expect((await getNoticePrefs(member.id)).mail).toEqual({ app: true, push: false });
    expect((await getPreferences(owner.id)).preferences.theme).toBe("system");
  });
  it("both count when two windows save at once", async () => {
    await Promise.all([savePreferences(member.id, { meeting: { mic: false } }), savePreferences(member.id, { meeting: { captions: false } })]);
    expect((await getPreferences(member.id)).preferences.meeting).toMatchObject({ mic: false, captions: false });
  });
  it("are refused without a session and with unknown fields", async () => {
    expect((await preferencesRoute.PATCH(patch({ theme: "dark" }))).status).toBe(401);
    signIn(member);
    expect((await preferencesRoute.PATCH(patch({ theme: "neon" }))).status).toBe(400);
    expect((await preferencesRoute.PATCH(patch({ userId: owner.id, theme: "dark" }))).status).toBe(400);
    expect((await preferencesRoute.PATCH(patch({ theme: "dark" }))).status).toBe(200);
  });
  it("keep times that make sense", async () => {
    expect((await saveSchedule(member.id, { quietHoursEnabled: true, quietStartMinute: 60, quietEndMinute: 60 })).ok).toBe(false);
    expect((await saveSchedule(member.id, { timeZone: "Africa/Lagos", defaultReminders: [10, 10, 60] })).ok).toBe(true);
    expect(await getSchedule(member.id)).toMatchObject({ timeZone: "Africa/Lagos", timeZoneSet: true, defaultReminders: [10, 60] });
  });
});

describe("notices", () => {
  const entry = (userId: string) => ({ userId, kind: "calendar", title: "Hello" });
  it("leave out what somebody switched off, but never security", async () => {
    await savePreferences(member.id, { notifications: { invitations: { app: false } } });
    expect(await notifyPeople("invitations", [entry(member.id), entry(owner.id)])).toBe(1);
    expect(await notifyPeople("reminders", [entry(member.id)])).toBe(1);
    await securityNotice(member.id, "New sign-in", "Chrome on Windows");
    expect((await prisma.notification.findMany({ where: { userId: member.id }, select: { kind: true } })).map((row) => row.kind).sort()).toEqual(["calendar", "security"]);
  });
});

describe("rules of an organization", () => {
  it("are set by admins only, seen by members, hidden from others, and noted", async () => {
    signIn(member);
    expect((await policyRoute.PATCH(patch({ aiEnabled: false }), params(org))).status).toBe(403);
    signIn(stranger);
    expect((await policyRoute.PATCH(patch({ aiEnabled: false }), params(org))).status).toBe(404);
    expect((await getOrgPolicy(org)).aiEnabled).toBe(true);
    signIn(owner);
    expect((await policyRoute.PATCH(patch({ aiEnabled: false }), params(org))).status).toBe(200);
    expect(await readOrgPolicy(member.id, org)).toMatchObject({ ok: true, data: { editable: false, policy: { aiEnabled: false } } });
    expect((await readOrgPolicy(stranger.id, org)).ok).toBe(false);
    const log = await prisma.auditEvent.findMany({ where: { organizationId: org, action: "org.policy.update" }, select: { outcome: true, userId: true } });
    expect(log).toEqual(expect.arrayContaining([{ outcome: "denied", userId: member.id }, { outcome: "success", userId: owner.id }]));
  });

  it("switch AI off for everybody working there, and only there", async () => {
    await saveOrgPolicy(owner.id, org, { aiEnabled: false });
    signIn(member);
    active = org;
    // Refused before the provider is even loaded.
    await expect(gateway.runLlm({ system: "s", user: "u" })).rejects.toBeInstanceOf(gateway.AiDisabledError);
    expect(await gateway.aiAvailable()).toBe(false);
    signIn(stranger);
    active = org; // A cookie of an organization one isn't in changes nothing.
    const other = await gateway.runLlm({ system: "s", user: "u", timeoutMs: 1 }).catch((error: unknown) => error);
    expect(other).not.toBeInstanceOf(gateway.AiDisabledError);
  });

  it("close meetings to guests and make strangers wait", async () => {
    const record = await prisma.meetingRecord.create({ data: { organizationId: org, userId: owner.id, title: "Plan", status: "scheduled" } });
    await ensureMeetingRoom(record.id);
    await prisma.meetingAccessPolicy.create({ data: { meetingRecordId: record.id, waitingRoomEnabled: false, guestsAllowed: true } });
    const colleague: Requester = { userId: member.id, guestKey: null, name: "Mia", user: { id: member.id, email: member.email, name: "Mia", emailVerifiedAt: new Date() } };
    const join = async () => evaluateJoin((await loadMeetingContext(record.id))!, colleague, undefined, false);
    const before = await join();
    await saveOrgPolicy(owner.id, org, { guestsInMeetings: false, requireWaitingRoom: true });
    expect(before).toEqual({ allowed: true });
    expect(await join()).toMatchObject({ allowed: false, reason: "waiting-room" });
  });

  it("limit invitations to chosen domains", async () => {
    expect((await saveOrgPolicy(owner.id, org, { inviteDomains: ["not a domain!"] })).ok).toBe(false);
    expect((await saveOrgPolicy(owner.id, org, { inviteDomains: ["example.com"] })).ok).toBe(true);
    expect(await orgs.createInvitation(owner.id, org, "a@example.org", "member")).toMatchObject({ ok: false, code: "forbidden" });
    expect((await orgs.createInvitation(owner.id, org, "a@example.com", "member")).ok).toBe(true);
  });

  it("keep details to admins and details of others closed", async () => {
    expect(await saveOrgProfile(member.id, org, { description: "x" })).toMatchObject({ ok: false, code: "forbidden" });
    expect(await saveOrgProfile(owner.id, org, { description: "We build", website: "example.com", country: "NG" })).toMatchObject({ ok: true, data: { description: "We build", country: "NG" } });
    expect((await getOrgProfile(stranger.id, org)).ok).toBe(false);
  });
});

describe("suspending a member", () => {
  it("ends access at once and gives back role, team and title", async () => {
    const team = await prisma.organizationTeam.create({ data: { organizationId: org, name: "Core", nameKey: "core" } });
    await prisma.organizationTeamMember.create({ data: { teamId: team.id, userId: member.id, isLead: true } });
    await prisma.membership.update({ where: { userId_organizationId: { userId: member.id, organizationId: org } }, data: { title: "Lead" } });
    const seat = { userId_organizationId: { userId: member.id, organizationId: org } };

    expect((await orgs.suspendMember(member.id, org, owner.id)).ok).toBe(false);
    expect((await orgs.suspendMember(owner.id, org, owner.id)).ok).toBe(false);
    expect((await orgs.suspendMember(owner.id, org, member.id)).ok).toBe(true);
    expect(await prisma.membership.findUnique({ where: seat })).toBeNull();
    expect((await readOrgPolicy(member.id, org)).ok).toBe(false);
    // No way around it: not by an invitation, not in the database.
    expect(await orgs.createInvitation(owner.id, org, member.email, "member")).toMatchObject({ ok: false, code: "conflict" });
    await expect(prisma.membership.create({ data: { userId: member.id, organizationId: org, role: "member" } })).rejects.toThrow(/tenant_violation|42501|suspended/);

    expect((await orgs.reactivateMember(member.id, org, member.id)).ok).toBe(false);
    expect((await orgs.reactivateMember(owner.id, org, member.id)).ok).toBe(true);
    expect(await prisma.membership.findUnique({ where: seat, select: { role: true, title: true } })).toEqual({ role: "member", title: "Lead" });
    expect(await prisma.organizationTeamMember.findFirst({ where: { teamId: team.id, userId: member.id }, select: { isLead: true } })).toEqual({ isLead: true });
  });
  it("is closed to strangers, also over HTTP", async () => {
    signIn(stranger);
    const response = await suspendedRoute.POST(new Request("http://localhost/api", { method: "POST", body: JSON.stringify({ userId: member.id, action: "suspend" }), headers: { "Content-Type": "application/json", origin: "http://localhost", host: "localhost" } }), params(org));
    expect(response.status).toBeGreaterThanOrEqual(403);
    expect(await prisma.membership.count({ where: { userId: member.id, organizationId: org } })).toBe(1);
  });
});

describe("the download of one's data", () => {
  it("runs through every kind and holds only the own ones", async () => {
    await prisma.contact.create({ data: { userId: member.id, name: "Own Contact", emailAddress: "own@test.local" } });
    await prisma.contact.create({ data: { userId: stranger.id, name: "Foreign Contact", emailAddress: "foreign@test.local" } });
    const text = JSON.stringify(await exportAccount({ id: member.id, email: member.email, name: "Mia Member", emailVerifiedAt: new Date() }));
    expect(text).toContain("Own Contact");
    expect(text).not.toContain("Foreign Contact");
    expect(text).not.toMatch(/cipher|tokenHash/i);
  });
});

describe("leaving for good", () => {
  it("names what would be left without an owner", async () => {
    expect((await whatLeavingMeans(owner.id)).blocking.map((item) => item.id)).toEqual([org]);
    expect((await whatLeavingMeans(member.id)).blocking).toEqual([]);
  });
});
