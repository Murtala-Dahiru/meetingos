import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { loadAccess } from "@/lib/server/communicate/access";
import { addPeople, browseChannels, createChannel, createGroup, ensureGeneralChannel, getConversation, joinChannel, listConversations, openDirect, removePerson, setRole, updateConversation, updateSeat, findPeople } from "@/lib/server/communicate/conversations";
import { settled } from "@/lib/server/communicate/events";
import { acceptInvite, inviteGuest, listGuests, listInvites, previewInvite, revokeGuest, revokeInvite, savePolicy, createSpace, updateSpace } from "@/lib/server/communicate/guests";
import { changesSince, deleteMessage, editMessage, getMessage, getThread, listMessages, markRead, pin, react, save, sendMessage } from "@/lib/server/communicate/messages";
import { listMentions, listPinned, listSaved, listThreads, searchMessages, unreadBadge } from "@/lib/server/communicate/search";
import { listFiles } from "@/lib/server/communicate/files";
import { presenceOf } from "@/lib/server/communicate/presence";
import { removeMember } from "@/lib/server/orgs/service";
import { codeOf, listen, must, person, say, world, type Person } from "./communicate-fixtures";

let w: Awaited<ReturnType<typeof world>>;
let ear: ReturnType<typeof listen>;
const channel = (by: Person, name: string, visibility: "public" | "restricted" | "private", userIds: string[] = []) =>
  createChannel(by, w.acme.id, { name, description: "", visibility, category: "custom", userIds }).then((result) => must(result).id);

beforeAll(async () => {
  ear = listen();
  w = await world();
});

/** Every way to read or change a conversation, as somebody who may not. */
async function shutOut(viewer: Person, conversationId: string, messageId: string) {
  const codes = await Promise.all([
    getConversation(viewer, conversationId), listMessages(viewer, conversationId, {}), changesSince(viewer, conversationId, 0), getMessage(viewer, conversationId, messageId),
    getThread(viewer, conversationId, messageId), sendMessage(viewer, conversationId, { clientId: crypto.randomUUID(), body: "let me in" }), editMessage(viewer, conversationId, messageId, "x"),
    deleteMessage(viewer, conversationId, messageId), react(viewer, conversationId, messageId, "👍", true), pin(viewer, conversationId, messageId, true), save(viewer, conversationId, messageId, true),
    markRead(viewer, conversationId, 1), listPinned(viewer, conversationId), listFiles(viewer, conversationId, {}), joinChannel(viewer, conversationId), addPeople(viewer, conversationId, [viewer.id], true),
    updateConversation(viewer, conversationId, { name: "taken" }), updateSeat(viewer, conversationId, { pinned: true }), removePerson(viewer, conversationId, viewer.id), setRole(viewer, conversationId, viewer.id, "admin"),
    inviteGuest(viewer, { email: "x@example.test", company: "", days: 7, conversationId }), listInvites(viewer, { conversationId }),
  ]);
  expect(codes.map(codeOf)).toEqual(codes.map(() => "not-found"));
  expect(must(await searchMessages(viewer, { q: "secret", conversationId })).messages).toEqual([]);
}

describe("who can open what", () => {
  it("keeps a private channel from colleagues, admins and other organizations", async () => {
    const id = await channel(w.ben, "secret-plans", "private");
    const message = await say(w.ben, id, "the secret is 42");
    for (const outsider of [w.cara, w.olga, w.dan, w.gina]) await shutOut(outsider, id, message.id);
    // Not even its name shows, and trying to take the name says nothing about it.
    expect(must(await browseChannels(w.olga, w.acme.id, "")).some((row) => row.id === id)).toBe(false);
    const clash = await createChannel(w.olga, w.acme.id, { name: "secret plans", description: "", visibility: "public", category: "custom", userIds: [] });
    expect(clash).toMatchObject({ ok: false, code: "conflict" });
    expect(!clash.ok && clash.message).not.toMatch(/already/);
  });

  it("keeps direct conversations and groups to the people in them", async () => {
    const direct = must(await openDirect(w.ben, w.acme.id, w.cara.id)).id;
    await shutOut(w.olga, direct, (await say(w.ben, direct, "secret for cara")).id);
    const group = must(await createGroup(w.ben, w.acme.id, { name: "Trip", description: "", userIds: [w.cara.id] })).id;
    await shutOut(w.olga, group, (await say(w.ben, group, "secret trip")).id);
  });

  it("lets members look into public channels, but only take part after joining", async () => {
    const id = await channel(w.ben, "open-floor", "public");
    const message = await say(w.ben, id, "welcome");
    expect(must(await listMessages(w.cara, id, {})).messages.map((m) => m.body)).toContain("welcome");
    expect(codeOf(await sendMessage(w.cara, id, { clientId: "client-cara-1", body: "hi" }))).toBe("forbidden");
    expect(codeOf(await react(w.cara, id, message.id, "👍", true))).toBe("forbidden");
    expect(must(await joinChannel(w.cara, id)).joined).toBe(true);
    await say(w.cara, id, "hi");
    await shutOut(w.dan, id, message.id);
    await shutOut(w.gina, id, message.id);
  });

  it("lists restricted channels without letting people in", async () => {
    const id = await channel(w.ben, "finance", "restricted");
    const row = must(await browseChannels(w.cara, w.acme.id, "")).find((entry) => entry.id === id);
    expect(row).toMatchObject({ joined: false, visibility: "restricted" });
    expect(codeOf(await joinChannel(w.cara, id))).toBe("not-found");
    expect(codeOf(await listMessages(w.cara, id, {}))).toBe("not-found");
  });

  it("doesn't accept ids across conversations", async () => {
    const mine = await channel(w.ben, "mine", "private");
    const theirs = await channel(w.cara, "theirs", "private");
    const foreign = await say(w.cara, theirs, "secret elsewhere");
    expect(codeOf(await getMessage(w.ben, mine, foreign.id))).toBe("not-found");
    expect(codeOf(await editMessage(w.ben, mine, foreign.id, "x"))).toBe("not-found");
    expect(codeOf(await sendMessage(w.ben, mine, { clientId: "client-ben-01", body: "re", replyToId: foreign.id }))).toBe("not-found");
    expect(codeOf(await sendMessage(w.ben, mine, { clientId: "client-ben-02", body: "re", threadRootId: foreign.id }))).toBe("not-found");
  });

  it("won't add or message people of another organization", async () => {
    expect(codeOf(await openDirect(w.ben, w.acme.id, w.dan.id))).toBe("not-found");
    expect(codeOf(await openDirect(w.ben, w.rival.id, w.dan.id))).toBe("not-found");
    expect(codeOf(await createGroup(w.ben, w.acme.id, { name: "x", description: "", userIds: [w.dan.id] }))).toBe("invalid");
    expect(must(await findPeople(w.ben, w.rival.id, ""))).toEqual([]);
    expect(must(await findPeople(w.ben, w.acme.id, "")).map((p) => p.id)).not.toContain(w.dan.id);
    expect(must(await presenceOf(w.dan, [w.ben.id, w.dan.id])).map((p) => p.userId)).toEqual([w.dan.id]);
  });

  it("is enforced by the database as well", async () => {
    const id = await channel(w.ben, "guarded", "private");
    const other = await channel(w.ben, "guarded-too", "private");
    const root = await say(w.ben, id, "root");
    await expect(prisma.chatMember.create({ data: { conversationId: id, userId: w.dan.id } })).rejects.toThrow(/tenant_violation/);
    await expect(prisma.chatMember.create({ data: { conversationId: id, userId: w.gina.id, kind: "guest" } })).rejects.toThrow(/tenant_violation/);
    await expect(prisma.chatMessage.create({ data: { conversationId: other, senderName: "x", clientId: "c", seq: 99, anchorSeq: 99, revision: 99, threadRootId: root.id } })).rejects.toThrow(/tenant_violation/);
    await expect(prisma.chatConversation.create({ data: { organizationId: w.acme.id, kind: "direct" } })).rejects.toThrow();
    await expect(prisma.chatConversation.create({ data: { organizationId: w.acme.id, kind: "group", visibility: "public" } })).rejects.toThrow();
  });
});

describe("running a conversation", () => {
  it("leaves settings and people to admins", async () => {
    const id = await channel(w.ben, "team-x", "private", [w.cara.id]);
    expect(codeOf(await updateConversation(w.cara, id, { name: "other" }))).toBe("forbidden");
    expect(codeOf(await updateConversation(w.cara, id, { topic: "Friday" }))).toBe("ok");
    expect(codeOf(await updateConversation(w.cara, id, { topic: "Friday", postingPolicy: "admins" }))).toBe("forbidden");
    expect(codeOf(await removePerson(w.cara, id, w.ben.id))).toBe("forbidden");
    expect(codeOf(await setRole(w.cara, id, w.cara.id, "admin"))).toBe("forbidden");
    expect(codeOf(await setRole(w.ben, id, w.ben.id, "member"))).toBe("conflict");
    must(await updateConversation(w.ben, id, { invitePolicy: "admins", postingPolicy: "admins" }));
    expect(codeOf(await addPeople(w.cara, id, [w.olga.id], true))).toBe("forbidden");
    expect(codeOf(await sendMessage(w.cara, id, { clientId: "client-cara-2", body: "hi" }))).toBe("forbidden");
    const root = await say(w.ben, id, "announcement");
    await say(w.cara, id, "answer in the thread", { threadRootId: root.id });
    expect(codeOf(await sendMessage(w.cara, id, { clientId: "client-cara-3", body: "hi", threadRootId: root.id, alsoInMain: true }))).toBe("forbidden");
    expect(codeOf(await updateConversation(w.ben, id, { visibility: "public" }))).toBe("forbidden");
  });

  it("hands over when the last admin leaves, and ends their access", async () => {
    const id = await channel(w.ben, "handover", "private", [w.cara.id]);
    const message = await say(w.ben, id, "secret handover");
    must(await removePerson(w.ben, id, w.ben.id));
    expect(must(await getConversation(w.cara, id)).members).toMatchObject([{ id: w.cara.id, role: "admin" }]);
    await shutOut(w.ben, id, message.id);
    expect(await ear.to(w.ben, "gone")).toContainEqual({ k: "gone", c: id });
    await ear.clear();
    await say(w.cara, id, "secret after");
    expect(await ear.to(w.ben)).toEqual([]);
  });

  it("shows history to people added later only if that was chosen", async () => {
    const id = await channel(w.ben, "history", "private");
    const old = await say(w.ben, id, "old secret");
    must(await addPeople(w.ben, id, [w.cara.id], false));
    must(await addPeople(w.ben, id, [w.olga.id], true));
    const fresh = await say(w.ben, id, "new words", { replyToId: old.id });
    const late = await say(w.ben, id, "late answer to an old thread", { threadRootId: old.id });
    must(await pin(w.ben, id, old.id, true));
    expect(must(await listMessages(w.olga, id, {})).messages.map((m) => m.body)).toContain("old secret");
    const seen = must(await listMessages(w.cara, id, {})).messages;
    expect(seen.map((m) => m.body)).not.toContain("old secret");
    expect(seen.find((m) => m.id === fresh.id)?.replyTo?.preview).not.toMatch(/secret/);
    expect(must(await changesSince(w.cara, id, 0)).messages.map((m) => m.id)).not.toContain(late.id);
    for (const result of [await getMessage(w.cara, id, old.id), await getThread(w.cara, id, old.id), await react(w.cara, id, old.id, "👍", true)]) expect(codeOf(result)).toBe("not-found");
    expect(must(await listPinned(w.cara, id))).toEqual([]);
    expect(must(await searchMessages(w.cara, { q: "secret", conversationId: id })).messages).toEqual([]);
  });

  it("closes an archived conversation for writing and frees its name", async () => {
    const id = await channel(w.ben, "done-with-it", "public");
    const message = await say(w.ben, id, "last words");
    must(await updateConversation(w.ben, id, { archived: true }));
    expect(codeOf(await sendMessage(w.ben, id, { clientId: "client-ben-03", body: "x" }))).toBe("forbidden");
    expect(codeOf(await react(w.ben, id, message.id, "👍", true))).toBe("forbidden");
    expect(must(await listMessages(w.ben, id, {})).messages.length).toBeGreaterThan(0);
    await channel(w.ben, "done-with-it", "public");
    expect(codeOf(await updateConversation(w.ben, id, { archived: false }))).toBe("conflict");
  });

  it("follows the organization's rules", async () => {
    const org = await prisma.organization.create({ data: { name: "Strict", personal: false } });
    const [boss, worker] = await Promise.all([person("Boss", org.id, "owner"), person("Worker", org.id)]);
    expect(codeOf(await savePolicy(worker, org.id, { createPrivateChannels: "everyone" }))).toBe("forbidden");
    must(await savePolicy(boss, org.id, { createPrivateChannels: "admins", editWindowMinutes: 0, deleteMessages: "admins", mentionEveryone: "admins" }));
    expect(codeOf(await createChannel(worker, org.id, { name: "hidden", description: "", visibility: "private", category: "custom", userIds: [] }))).toBe("forbidden");
    const id = must(await createChannel(boss, org.id, { name: "all-of-us", description: "", visibility: "public", category: "general", userIds: [worker.id] })).id;
    const message = await say(worker, id, "typo");
    expect(codeOf(await editMessage(worker, id, message.id, "fixed"))).toBe("forbidden");
    expect(codeOf(await deleteMessage(worker, id, message.id))).toBe("forbidden");
    expect(codeOf(await sendMessage(worker, id, { clientId: "client-work-1", body: "<!everyone>" }))).toBe("forbidden");
    expect(codeOf(await deleteMessage(boss, id, message.id))).toBe("ok");
  });
});

describe("joining and leaving the organization", () => {
  it("puts newcomers into the channel for everybody", async () => {
    await Promise.all([ensureGeneralChannel(w.rival.id), ensureGeneralChannel(w.rival.id)]);
    const rows = await prisma.chatConversation.findMany({ where: { organizationId: w.rival.id } });
    expect(rows).toHaveLength(1);
    const newcomer = await person("New Rival", w.rival.id);
    const mine = must(await listConversations(newcomer, w.rival.id));
    expect(mine).toMatchObject([{ title: "general", unread: 0, joined: true }]);
    expect(codeOf(await removePerson(newcomer, rows[0]!.id, newcomer.id))).toBe("forbidden");
  });

  it("ends every seat when somebody is removed, and forgets their notifications", async () => {
    const leaver = await person("Leaver", w.acme.id);
    const id = await channel(w.ben, "leavers", "private", [leaver.id]);
    const direct = must(await openDirect(w.ben, w.acme.id, leaver.id)).id;
    const message = await say(w.ben, direct, "secret for the leaver");
    await settled();
    expect(await prisma.notification.count({ where: { userId: leaver.id } })).toBeGreaterThan(0);
    expect((await removeMember(w.olga.id, w.acme.id, leaver.id)).ok).toBe(true);
    await shutOut(leaver, id, message.id);
    await shutOut(leaver, direct, message.id);
    expect(await prisma.notification.count({ where: { userId: leaver.id, sourceId: { in: [id, direct] } } })).toBe(0);
    expect(await prisma.chatMember.count({ where: { userId: leaver.id } })).toBe(0);
    await ear.clear();
    await say(w.ben, direct, "secret afterwards");
    expect(await ear.to(leaver)).toEqual([]);
  });

  it("ends seats even if the membership is deleted directly", async () => {
    const leaver = await person("Raw Leaver", w.acme.id);
    const id = await channel(w.ben, "raw-leavers", "private", [leaver.id]);
    await prisma.membership.deleteMany({ where: { userId: leaver.id } });
    expect(await loadAccess(leaver.id, id)).toBeNull();
    expect(await prisma.chatMember.count({ where: { userId: leaver.id } })).toBe(0);
  });
});

describe("guests", () => {
  const invite = async (by: Person, email: string, target: { conversationId?: string; spaceId?: string }) => inviteGuest(by, { email, company: "Client Ltd", days: 7, ...target });

  it("see the one conversation they were invited to, from then on", async () => {
    const id = await channel(w.olga, "client-room", "private", [w.ben.id]);
    const other = await channel(w.olga, "client-gossip", "private");
    const open = await channel(w.olga, "for-members", "public");
    const before = await say(w.olga, id, "secret before the guest");
    await say(w.olga, other, "secret gossip");
    const openMessage = await say(w.olga, open, "secret among members");
    expect(codeOf(await invite(w.ben, w.gina.email, { conversationId: id }))).toBe("forbidden");
    expect(codeOf(await invite(w.olga, w.cara.email, { conversationId: id }))).toBe("conflict");
    const { token, invite: row } = must(await invite(w.olga, w.gina.email, { conversationId: id }));
    expect(JSON.stringify(await prisma.chatInvite.findUnique({ where: { id: row.id } }))).not.toContain(token);
    expect(must(await previewInvite(token))).toMatchObject({ email: w.gina.email, where: "#client-room" });
    expect(codeOf(await acceptInvite(w.dan, token))).toBe("forbidden");
    expect(codeOf(await acceptInvite({ ...w.gina, emailVerifiedAt: null }, token))).toBe("forbidden");
    expect((await Promise.all([acceptInvite(w.gina, token), acceptInvite(w.gina, token)])).map(codeOf).sort()).toEqual(["expired", "ok"]);

    expect(must(await listConversations(w.gina, "none"))).toMatchObject([{ id, asGuest: true, external: true }]);
    expect(must(await listConversations(w.olga, w.acme.id)).find((c) => c.id === id)).toMatchObject({ external: true, asGuest: false });
    expect(must(await listMessages(w.gina, id, {})).messages.map((m) => m.body)).not.toContain("secret before the guest");
    expect(codeOf(await getMessage(w.gina, id, before.id))).toBe("not-found");
    await shutOut(w.gina, open, openMessage.id);
    await say(w.gina, id, "hello from outside");

    // A guest runs nothing, invites nobody and sees no addresses.
    const detail = must(await getConversation(w.gina, id));
    expect(detail.can).toMatchObject({ manage: false, addPeople: false, inviteGuests: false, mentionEveryone: false, post: true });
    expect(detail.members.every((member) => member.email === undefined)).toBe(true);
    expect(codeOf(await setRole(w.olga, id, w.gina.id, "admin"))).toBe("invalid");
    expect(codeOf(await createChannel(w.gina, w.acme.id, { name: "mine", description: "", visibility: "public", category: "custom", userIds: [] }))).toBe("not-found");
    expect(codeOf(await openDirect(w.gina, w.acme.id, w.ben.id))).toBe("not-found");
    expect(must(await browseChannels(w.olga, w.acme.id, "")).length).toBeGreaterThan(0);
    expect(codeOf(await browseChannels(w.gina, w.acme.id, ""))).toBe("not-found");
    expect(codeOf(await listGuests(w.ben, w.acme.id))).toBe("forbidden");

    // Withdrawing ends all of it at once.
    expect(must(await listGuests(w.olga, w.acme.id))).toMatchObject([{ userId: w.gina.id, company: "Client Ltd" }]);
    expect(codeOf(await revokeGuest(w.ben, w.acme.id, w.gina.id))).toBe("forbidden");
    must(await revokeGuest(w.olga, w.acme.id, w.gina.id));
    await shutOut(w.gina, id, before.id);
    await ear.clear();
    await say(w.olga, id, "secret after the guest");
    expect(await ear.to(w.gina)).toEqual([]);
    await expect(prisma.chatMember.create({ data: { conversationId: id, userId: w.gina.id, kind: "guest" } })).rejects.toThrow(/tenant_violation/);
  });

  it("can't use a withdrawn, replaced or expired link", async () => {
    const id = await channel(w.olga, "links", "private");
    const first = must(await invite(w.olga, "a@example.test", { conversationId: id }));
    const second = must(await invite(w.olga, "a@example.test", { conversationId: id }));
    expect(codeOf(await previewInvite(first.token))).toBe("expired");
    expect(codeOf(await revokeInvite(w.dan, second.invite.id))).toBe("not-found");
    must(await revokeInvite(w.olga, second.invite.id));
    expect(codeOf(await previewInvite(second.token))).toBe("expired");
    const third = must(await invite(w.olga, "a@example.test", { conversationId: id }));
    await prisma.chatInvite.update({ where: { id: third.invite.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(codeOf(await previewInvite(third.token))).toBe("expired");
    const late = { ...(await person("Late")), email: "a@example.test" };
    expect(codeOf(await acceptInvite(late, third.token))).toBe("expired");
    expect(codeOf(await previewInvite("no-such-token-at-all"))).toBe("not-found");
  });

  it("can't use a link of somebody who has left the organization", async () => {
    const leaver = await person("Leaver", w.acme.id);
    const id = must(await createChannel(leaver, w.acme.id, { name: "leaver-room", description: "", visibility: "private", category: "project", userIds: [w.olga.id] })).id;
    await prisma.chatPolicy.upsert({ where: { organizationId: w.acme.id }, create: { organizationId: w.acme.id, inviteGuests: "everyone" }, update: { inviteGuests: "everyone" } });
    const guest = await person("Invited Late");
    const { token } = must(await invite(leaver, guest.email, { conversationId: id }));
    must(await previewInvite(token));
    await prisma.membership.deleteMany({ where: { userId: leaver.id, organizationId: w.acme.id } });
    expect(codeOf(await previewInvite(token))).toBe("expired");
    expect(codeOf(await acceptInvite(guest, token))).toBe("expired");
    await prisma.chatPolicy.update({ where: { organizationId: w.acme.id }, data: { inviteGuests: "admins" } });
  });

  it("of a space get its shared channels, not its public ones", async () => {
    expect(codeOf(await createSpace(w.ben, w.acme.id, { name: "Client", description: "", kind: "client" }))).toBe("forbidden");
    const space = must(await createSpace(w.olga, w.acme.id, { name: "Client", description: "", kind: "client" })).id;
    const make = (name: string, visibility: "public" | "private") => createChannel(w.olga, w.acme.id, { name, description: "", visibility, category: "project", userIds: [], spaceId: space }).then((r) => must(r).id);
    const [shared] = [await make("space-shared", "private"), await make("space-internal", "public")];
    const hugo = await person("Hugo Client");
    const { token } = must(await invite(w.olga, hugo.email, { spaceId: space }));
    must(await acceptInvite(hugo, token));
    expect(must(await listConversations(hugo, "none")).map((c) => c.id)).toEqual([shared]);
    const pending = must(await invite(w.olga, "later@example.test", { spaceId: space }));
    must(await updateSpace(w.olga, space, { archived: true }));
    expect(codeOf(await previewInvite(pending.token))).toBe("expired");
  });
});

describe("personal lists", () => {
  it("contain only what is still readable", async () => {
    const reader = await person("Reader", w.acme.id);
    const id = await channel(w.ben, "lists", "private", [reader.id]);
    const root = await say(w.ben, id, `secret for <@${reader.id}>`);
    await say(w.ben, id, "more", { threadRootId: root.id });
    must(await save(reader, id, root.id, true));
    await say(reader, id, "me too", { threadRootId: root.id });
    await say(w.ben, id, "and more", { threadRootId: root.id });
    await settled();
    expect(must(await listMentions(reader)).messages).toHaveLength(1);
    expect(must(await listSaved(reader)).messages).toHaveLength(1);
    expect(must(await listThreads(reader)).threads).toMatchObject([{ id: root.id, unreadReplies: 1 }]);
    expect(await unreadBadge(reader.id)).toMatchObject({ mentions: 1, threads: 1 });
    must(await removePerson(w.ben, id, reader.id));
    expect(must(await listMentions(reader)).messages).toEqual([]);
    expect(must(await listSaved(reader)).messages).toEqual([]);
    expect(must(await listThreads(reader)).threads).toEqual([]);
    expect(await unreadBadge(reader.id)).toEqual({ unread: 0, mentions: 0, threads: 0 });
  });
});
