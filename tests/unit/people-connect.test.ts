/**
 * Connecting, searching and sharing, always inside what the viewer may see. Acme and Rival
 * are separate organizations; Zoe is outside both.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string } }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session.user, getSessionClaims: async () => (session.user ? { sub: session.user.id } : null) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

import { GET as sectionsRoute } from "@/app/api/people/[id]/sections/route";
import { POST as invitationsRoute } from "@/app/api/people/invitations/route";
import { GET as searchRoute } from "@/app/api/people/search/route";
import { GET as sharesRoute } from "@/app/api/people/shares/route";
import { GET as workspaceRoute, POST as workspaceWrite } from "@/app/api/people/workspace/[orgId]/route";
import { openDirect } from "@/lib/server/communicate/conversations";
import { prisma } from "@/lib/server/db";
import { removeMember } from "@/lib/server/orgs/service";
import { addPerson, inviteToMeeting, personContext } from "@/lib/server/people/actions";
import { answerInvitation, confirmInvitation, disconnect, inviteToConnect, listInvitations, resendInvitation, welcome, withdrawInvitation } from "@/lib/server/people/invitations";
import { saveNote } from "@/lib/server/people/notes";
import { loadPerson, personCard } from "@/lib/server/people/person";
import { getContinuity } from "@/lib/server/people/profile";
import { profilesOf, saveOwnProfile } from "@/lib/server/people/profiles";
import { searchPeople } from "@/lib/server/people/search";
import { setShare } from "@/lib/server/people/shares";
import { saveTeam, setMemberTitle, setTeamMember } from "@/lib/server/people/teams";
import { getRelationshipTimeline } from "@/lib/server/people/timeline";
import { must, organization, person, say, world, type Person } from "./communicate-fixtures";

type World = Awaited<ReturnType<typeof world>>;
let w: World;
let zoe: Person;

const contact = async (owner: Person, name: string, email: string, more: object = {}) =>
  (await prisma.contact.create({ data: { userId: owner.id, name, emailAddress: email.toLowerCase(), source: "manual", identities: { create: { userId: owner.id, kind: "email", value: email.toLowerCase(), isPrimary: true } }, ...more }, select: { id: true } })).id;
const ok = <T extends { ok: boolean }>(result: T) => {
  if (!result.ok) throw new Error(JSON.stringify(result));
  return result as Extract<T, { ok: true }>;
};
const get = (path: string) => new Request(`http://localhost${path}`);
const handleOf = async (user: Person) => (await profilesOf([user.id])).get(user.id)!.handle;
const tokenOf = (link: string | null) => link!.split("/connect/")[1]!;

beforeAll(async () => {
  process.env.APP_URL = "http://localhost:3000";
  w = await world();
  zoe = await person("Zoe Outside");
  await profilesOf([w.olga, w.ben, w.cara, w.dan, w.gina, zoe].map((item) => item.id));
});

describe("invitations", () => {
  it("connect both sides, linked to the right account", async () => {
    const [ivy, jo] = await Promise.all([person("Ivy Inviter"), person("Jo Joiner")]);
    ok(await saveOwnProfile(jo, { phone: "+44 1234 567890" }));
    const id = await contact(ivy, "Jo J.", jo.email);
    const sent = ok(await inviteToConnect(ivy, id, { message: "We met in Lagos", send: true }));
    // Nothing is mailed without a mailbox, and it says so.
    expect(sent.mail).toBe("no-account");
    expect(sent.invitation).toMatchObject({ status: "pending", email: jo.email, delivery: "link" });
    expect((await personCard(ivy, id))!.invited).toBe(true);
    expect((await listInvitations(jo)).received).toMatchObject([{ from: "Ivy Inviter", message: "We met in Lagos" }]);
    expect(await prisma.notification.count({ where: { userId: jo.id, kind: "connection" } })).toBe(1);
    expect((await listInvitations(w.dan)).received).toEqual([]);
    const accepted = ok(await answerInvitation(jo, { token: tokenOf(sent.link) }, true));
    expect(accepted.status).toBe("connected");
    expect(await personCard(ivy, id)).toMatchObject({ relation: "connection", kind: "account", handle: await handleOf(jo), phone: "+44 1234 567890", contact: { id } });
    expect(await personCard(jo, accepted.contactId!)).toMatchObject({ relation: "connection", name: "Ivy Inviter" });
    expect(await answerInvitation(w.ben, { token: tokenOf(sent.link) }, true)).toMatchObject({ code: "conflict" });
    expect(await inviteToConnect(ivy, id, { message: "", send: false })).toMatchObject({ code: "conflict" });
    const events = (await getRelationshipTimeline(ivy, (await loadPerson(ivy, id))!, { types: ["milestone"] })).events.map((item) => item.title);
    expect(events).toEqual(["You connected", "You invited Jo to connect", "Added to your people"]);
    // Ending it closes what only connections see; the contact stays.
    ok(await disconnect(jo, ivy.id));
    expect(await personCard(ivy, id)).toMatchObject({ kind: "contact", handle: null, phone: null });
  });

  it("accepted from another address wait for the inviter, who can refuse", async () => {
    const [ivy, stranger, real] = await Promise.all([person("Ira Inviter"), person("Sly Stranger"), person("Rita Real")]);
    const first = ok(await inviteToConnect(ivy, "rita@old-job.test", { message: "", name: "Rita", send: false }));
    expect(ok(await answerInvitation(stranger, { token: tokenOf(first.link) }, true)).status).toBe("to-confirm");
    expect(await personCard(ivy, `u_${stranger.id}`)).toBeNull();
    expect(await personCard(stranger, `u_${ivy.id}`)).toBeNull();
    expect((await listInvitations(ivy)).sent[0]).toMatchObject({ status: "to-confirm", acceptedBy: { name: "Sly Stranger", email: stranger.email } });
    ok(await confirmInvitation(ivy, first.invitation.id, false));
    expect(await personCard(ivy, `u_${stranger.id}`)).toBeNull();
    const second = ok(await inviteToConnect(ivy, "rita@old-job.test", { message: "", name: "Rita", send: false }));
    ok(await answerInvitation(real, { token: tokenOf(second.link) }, true));
    expect(await confirmInvitation(stranger, second.invitation.id, true)).toMatchObject({ code: "not-found" });
    ok(await confirmInvitation(ivy, second.invitation.id, true));
    expect(await personCard(ivy, `u_${real.id}`)).toMatchObject({ relation: "connection", name: "Rita Real" });
  });

  it("expire, are withdrawn, declined and renewed", async () => {
    const [ivy, jo] = await Promise.all([person("Una Inviter"), person("Lou Listener")]);
    const one = ok(await inviteToConnect(ivy, jo.email, { message: "", send: false }));
    const again = ok(await resendInvitation(ivy, one.invitation.id, false));
    expect(await answerInvitation(jo, { token: tokenOf(one.link) }, true)).toMatchObject({ code: "not-found" });
    await prisma.contactInvitation.update({ where: { id: one.invitation.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await answerInvitation(jo, { token: tokenOf(again.link) }, true)).toMatchObject({ code: "conflict" });
    expect((await listInvitations(ivy)).sent[0]!.status).toBe("expired");
    const two = ok(await inviteToConnect(ivy, jo.email, { message: "", send: false }));
    expect(await answerInvitation(w.dan, { token: tokenOf(two.link) }, false)).toMatchObject({ code: "forbidden" });
    expect(await withdrawInvitation(w.dan, two.invitation.id)).toMatchObject({ code: "not-found" });
    ok(await answerInvitation(jo, { id: two.invitation.id }, false));
    expect((await listInvitations(ivy)).sent[0]!.status).toBe("declined");
    const three = ok(await inviteToConnect(ivy, jo.email, { message: "", send: false }));
    ok(await withdrawInvitation(ivy, three.invitation.id));
    expect(await answerInvitation(jo, { id: three.invitation.id }, true)).toMatchObject({ code: "conflict" });
    expect(await answerInvitation(w.dan, { id: three.invitation.id }, true)).toMatchObject({ code: "not-found" });
  });

  it("wait for somebody who signs up later", async () => {
    const ivy = await person("Pia Patient");
    ok(await inviteToConnect(ivy, "late@example.test", { message: "", send: false }));
    const late = await prisma.user.create({ data: { name: "Late Comer", email: "late@example.test", emailVerifiedAt: new Date() } });
    await welcome(late.id);
    expect(await prisma.notification.count({ where: { userId: late.id, kind: "connection" } })).toBe(1);
    expect((await handleOf(late as Person)).startsWith("late.comer")).toBe(true);
  });

  it("only take the invited person's word through the API, too", async () => {
    session.user = w.dan;
    const response = await invitationsRoute(new Request("http://localhost/x", { method: "POST", body: JSON.stringify({ action: "invite", ref: `u_${w.olga.id}` }) }));
    expect(response.status).toBe(404);
  });
});

describe("search", () => {
  it("finds people by name, username, address, team, title and organization, once each", async () => {
    const org = await organization("Orchid");
    const [boss, sam] = await Promise.all([person("Rosa Boss", org.id, "owner"), person("Sam Searchable", org.id)]);
    const team = ok(await saveTeam(boss.id, org.id, { name: "Falcon crew", description: "" }));
    ok(await setTeamMember(boss.id, org.id, team.teamId, sam.id, { member: true, isLead: true }));
    ok(await setMemberTitle(boss.id, org.id, sam.id, "Cartographer"));
    const handle = await handleOf(sam);
    for (const q of ["Sam Sea", `@${handle}`, handle.slice(0, 6), sam.email, "Falcon", "cartogra", "Orchid Sam"]) {
      expect([q, (await searchPeople(boss, q)).map((hit) => hit.userId)]).toEqual([q, [sam.id]]);
    }
    // As a contact, too, the person is one result.
    const added = ok(await addPerson(boss, `u_${sam.id}`));
    expect(await searchPeople(boss, "Sam")).toMatchObject([{ ref: added.contactId, kind: "contact", handle, isContact: true }]);
    // Nobody outside sees any of it.
    for (const q of ["Sam", `@${handle}`, sam.email, "Falcon", "Orchid"]) expect([q, await searchPeople(w.dan, q)]).toEqual([q, []]);
    expect(await searchPeople(boss, "%")).toEqual([]);
  });

  it("the API never shows other people's contacts", async () => {
    await contact(w.dan, "Zebulon Hidden", "zeb@hidden.test");
    session.user = w.olga;
    expect(await (await searchRoute(get("/api/people/search?q=Zebulon"))).json()).toEqual({ ok: true, people: [] });
  });
});

describe("shared contacts", () => {
  it("show a card to the organization, never the notes, and end with the owner's membership", async () => {
    const org = await organization("Sharing");
    const [owner, mate] = await Promise.all([person("Sue Sharer", org.id), person("Max Mate", org.id, "owner")]);
    const id = await contact(owner, "Vendor Vic", "vic@vendor.test", { phone: "+44 9999 8888" });
    ok(await saveNote(owner.id, id, { noteId: null, body: "Pays late", baseUpdatedAt: null }));
    expect(await personCard(mate, `s_${id}`)).toBeNull();
    expect(await setShare(mate.id, id, org.id, true)).toMatchObject({ code: "not-found" });
    expect(await setShare(owner.id, id, w.rival.id, true)).toMatchObject({ code: "not-found" });
    await expect(prisma.contactShare.create({ data: { contactId: id, organizationId: w.rival.id, sharedById: owner.id } })).rejects.toThrow(/tenant_violation/);
    ok(await setShare(owner.id, id, org.id, true));
    const card = await personCard(mate, "vic@vendor.test");
    expect(card).toMatchObject({ kind: "shared", ref: `s_${id}`, phone: "+44 9999 8888", sharedBy: [{ name: "Sue Sharer" }], can: { addContact: true, removeContact: false } });
    session.user = mate;
    const text = await (await sectionsRoute(get("/x?section=continuity"), { params: Promise.resolve({ id: `s_${id}` }) })).text();
    expect(text).not.toContain("Pays late");
    expect(((await (await sharesRoute(get(`/x?org=${org.id}`))).json()) as { total: number }).total).toBe(1);
    session.user = w.dan;
    expect(((await (await sharesRoute(get(`/x?org=${org.id}`))).json()) as { total: number }).total).toBe(0);
    expect((await searchPeople(mate, "Vendor")).map((hit) => hit.kind)).toEqual(["shared"]);
    must(await removeMember(mate.id, org.id, owner.id));
    expect(await prisma.contactShare.count({ where: { contactId: id } })).toBe(0);
    expect(await personCard(mate, `s_${id}`)).toBeNull();
    // The former colleague is a stranger again.
    expect(await personCard(mate, `u_${owner.id}`)).toBeNull();
  });
});

describe("the organization directory", () => {
  it("is for members; only admins change teams, everybody their own title", async () => {
    session.user = w.ben;
    const params = { params: Promise.resolve({ orgId: w.acme.id }) };
    const write = async (user: Person, body: object) => {
      session.user = user;
      return (await workspaceWrite(new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) }), params)).status;
    };
    const body = (await (await workspaceRoute(get("/x?q=olga"), params)).json()) as { people: { name: string; role: string }[]; organization: { canManage: boolean } };
    expect(body.people).toMatchObject([{ name: "Olga Owner", role: "owner" }]);
    expect(body.organization.canManage).toBe(false);
    session.user = w.dan;
    expect((await workspaceRoute(get("/x"), params)).status).toBe(404);
    expect(await write(w.dan, { action: "save-team", name: "Spies" })).toBe(404);
    expect(await write(w.ben, { action: "save-team", name: "Rebels" })).toBe(403);
    expect(await write(w.ben, { action: "title", userId: w.ben.id, title: "Bridge builder" })).toBe(200);
    expect(await write(w.ben, { action: "title", userId: w.olga.id, title: "Minion" })).toBe(403);
    expect(await write(w.olga, { action: "save-team", name: "Core" })).toBe(200);
    expect(await write(w.olga, { action: "save-team", name: " core " })).toBe(409);
    const team = await prisma.organizationTeam.findFirstOrThrow({ where: { organizationId: w.acme.id, nameKey: "core" } });
    expect(await write(w.olga, { action: "seat", teamId: team.id, userId: w.dan.id, member: true })).toBe(404);
    await expect(prisma.organizationTeamMember.create({ data: { teamId: team.id, userId: w.dan.id } })).rejects.toThrow(/tenant_violation/);
  });
});

describe("context and insights", () => {
  it("come from real records, chats included", async () => {
    const [ann, bob] = await Promise.all([person("Ann Talker", w.acme.id), person("Bob Talker", w.acme.id)]);
    expect(await personContext(ann, `u_${bob.id}`)).toEqual({ last: null, next: null, openCommitments: 0 });
    const chat = must(await openDirect(ann, w.acme.id, bob.id));
    await say(bob, chat.id, "Good morning");
    const subject = (await loadPerson(ann, `u_${bob.id}`))!;
    expect(await personContext(ann, `u_${bob.id}`)).toMatchObject({ last: { kind: "chat", title: "1 message" } });
    const continuity = await getContinuity(ann, subject);
    expect(continuity.lastInteraction).toMatchObject({ kind: "chat" });
    expect(continuity.insights.map((item) => item.key)).toEqual([`org:${w.acme.id}`]);
    // Somebody else's view of the same person holds nothing of it.
    expect((await personContext(w.cara, `u_${bob.id}`))!.last).toBeNull();
    expect(await personContext(w.dan, `u_${bob.id}`)).toBeNull();
  });

  it("asks a colleague into a meeting one organizes, and into no other", async () => {
    const meeting = await prisma.meetingRecord.create({ data: { userId: w.olga.id, organizationId: w.acme.id, title: "Now", origin: "instant" } });
    expect(ok(await inviteToMeeting(w.olga, meeting.id, `u_${w.cara.id}`)).told).toBe(true);
    expect(await prisma.meetingInvitation.count({ where: { meetingRecordId: meeting.id, email: w.cara.email } })).toBe(1);
    expect(await inviteToMeeting(w.ben, meeting.id, `u_${w.cara.id}`)).toMatchObject({ code: "not-found" });
    // An address without a known account: invited, but nobody claims they were told.
    expect(ok(await inviteToMeeting(w.olga, meeting.id, w.dan.email)).told).toBe(false);
  });
});
