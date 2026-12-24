import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { createChannel, createGroup, getConversation, joinChannel, listConversations, openDirect, updateSeat } from "@/lib/server/communicate/conversations";
import { settled, topicOf } from "@/lib/server/communicate/events";
import { beginUpload, clearFiles, completeUpload, listFiles, openFile, removeFile } from "@/lib/server/communicate/files";
import { applyRetention } from "@/lib/server/communicate/jobs";
import { changesSince, deleteMessage, editMessage, follow, forwardMessage, getMessage, getThread, listMessages, listVersions, markRead, react, readThread, sendMessage, typing } from "@/lib/server/communicate/messages";
import { heartbeat, presenceOf, saveSettings, stateOf } from "@/lib/server/communicate/presence";
import { isPushEndpoint } from "@/lib/server/communicate/push";
import { searchMessages, unreadBadge } from "@/lib/server/communicate/search";
import { codeOf, listen, memoryStorage, must, person, say, world, type Person } from "./communicate-fixtures";

let w: Awaited<ReturnType<typeof world>>;
let ear: ReturnType<typeof listen>;
let disk: ReturnType<typeof memoryStorage>;
const direct = async (a: Person, b: Person) => must(await openDirect(a, w.acme.id, b.id)).id;
const group = async (by: Person, others: Person[]) => must(await createGroup(by, w.acme.id, { name: `Group ${randomUUID().slice(0, 4)}`, description: "", userIds: others.map((p) => p.id) })).id;
const notices = async (p: Person) => {
  await settled();
  return prisma.notification.findMany({ where: { userId: p.id, readAt: null }, orderBy: { createdAt: "desc" } });
};

beforeAll(async () => {
  ear = listen();
  disk = memoryStorage();
  w = await world();
});

describe("sending", () => {
  it("numbers messages without gaps or doubles when many send at once", async () => {
    const id = await group(w.ben, [w.cara, w.olga]);
    const before = must(await getConversation(w.ben, id)).lastSeq;
    await Promise.all(Array.from({ length: 24 }, (_, index) => say([w.ben, w.cara, w.olga][index % 3]!, id, `m${index}`)));
    const rows = await prisma.chatMessage.findMany({ where: { conversationId: id, seq: { gt: before } }, orderBy: { seq: "asc" } });
    expect(rows.map((row) => row.seq)).toEqual(Array.from({ length: 24 }, (_, index) => before + 1 + index));
    // Later numbers were written later.
    const page = must(await listMessages(w.ben, id, {}));
    expect(page.messages.map((m) => m.seq)).toEqual([...page.messages.map((m) => m.seq)].sort((a, b) => a - b));
  });

  it("stores a repeated send once", async () => {
    const id = await direct(w.ben, w.cara);
    const clientId = randomUUID();
    const results = await Promise.all(Array.from({ length: 5 }, () => sendMessage(w.ben, id, { clientId, body: "only once" })));
    expect(new Set(results.map((r) => must(r).id)).size).toBe(1);
    expect(await prisma.chatMessage.count({ where: { conversationId: id, clientId } })).toBe(1);
    // The same id from somebody else is another message.
    expect(must(await sendMessage(w.cara, id, { clientId, body: "mine" })).body).toBe("mine");
  });

  it("refuses what isn't a message", async () => {
    const id = await direct(w.ben, w.cara);
    expect(codeOf(await sendMessage(w.ben, id, { clientId: randomUUID(), body: "   \n " }))).toBe("invalid");
    expect(codeOf(await sendMessage(w.ben, id, { clientId: randomUUID(), body: "x".repeat(12_001) }))).toBe("invalid");
    expect(codeOf(await sendMessage(w.ben, id, { clientId: randomUUID(), body: "x", fileIds: ["nope"] }))).toBe("invalid");
  });

  it("opens one direct conversation per pair, whoever starts and how often", async () => {
    const [x, y] = await Promise.all([person("X", w.acme.id), person("Y", w.acme.id)]);
    const ids = await Promise.all([direct(x, y), direct(y, x), direct(x, y)]);
    expect(new Set(ids).size).toBe(1);
    const self = await direct(x, x);
    await say(x, self, "note to self");
    expect(must(await listConversations(x, w.acme.id)).find((c) => c.id === self)).toMatchObject({ title: "Notes to yourself", unread: 0 });
  });
});

describe("reading", () => {
  it("pages both ways and around a message", async () => {
    const id = await group(w.ben, [w.cara]);
    const first = must(await getConversation(w.ben, id)).lastSeq;
    await prisma.chatMessage.createMany({ data: Array.from({ length: 100 }, (_, i) => ({ conversationId: id, senderId: w.ben.id, senderName: "Ben", body: `n${i + 1}`, clientId: `bulk-${i}`, seq: first + i + 1, anchorSeq: first + i + 1, revision: first + i + 1 })) });
    await prisma.chatConversation.update({ where: { id }, data: { lastSeq: first + 100, revision: first + 100 } });
    const last = must(await listMessages(w.cara, id, {}));
    expect(last.messages.at(-1)!.body).toBe("n100");
    expect(last).toMatchObject({ hasOlder: true, hasNewer: false });
    const older = must(await listMessages(w.cara, id, { before: last.messages[0]!.seq }));
    expect(older.messages.at(-1)!.seq).toBe(last.messages[0]!.seq - 1);
    const around = must(await listMessages(w.cara, id, { around: first + 50 }));
    expect(around.messages.map((m) => m.body)).toContain("n50");
    expect(around).toMatchObject({ hasOlder: true, hasNewer: true });
    const newer = must(await listMessages(w.cara, id, { after: around.messages.at(-1)!.seq }));
    expect(newer.messages[0]!.seq).toBe(around.messages.at(-1)!.seq + 1);
  });

  it("brings somebody who was away up to date, changes included", async () => {
    const id = await direct(w.ben, w.olga);
    const [a, b] = [await say(w.ben, id, "a"), await say(w.ben, id, "b")];
    const since = must(await listMessages(w.olga, id, {})).revision;
    must(await editMessage(w.ben, id, a.id, "a, edited"));
    must(await deleteMessage(w.ben, id, b.id));
    const c = await say(w.ben, id, "c");
    must(await react(w.ben, id, c.id, "🎉", true));
    const changes = must(await changesSince(w.olga, id, since));
    expect(changes.reset).toBe(false);
    const found = new Map(changes.messages.map((m) => [m.id, m]));
    expect(found.get(a.id)).toMatchObject({ body: "a, edited" });
    expect(found.get(b.id)).toMatchObject({ body: "", files: [] });
    expect(found.get(b.id)!.deletedAt).not.toBeNull();
    expect(found.get(c.id)!.reactions).toMatchObject([{ emoji: "🎉", count: 1, mine: false }]);
    expect(must(await changesSince(w.olga, id, changes.revision)).messages).toEqual([]);
  });

  it("counts what is new, for each person", async () => {
    const reader = await person("Counter", w.acme.id);
    const id = await group(w.ben, [reader]);
    await say(w.ben, id, "1");
    const root = await say(w.ben, id, `2 <@${reader.id}>`);
    await say(w.ben, id, "in a thread only", { threadRootId: root.id });
    const mine = async () => must(await listConversations(reader, w.acme.id)).find((c) => c.id === id)!;
    expect(await mine()).toMatchObject({ unread: 2, mentions: 1 });
    expect(must(await listConversations(w.ben, w.acme.id)).find((c) => c.id === id)).toMatchObject({ unread: 0 });
    must(await markRead(reader, id, root.seq));
    expect(await mine()).toMatchObject({ unread: 0, mentions: 0 });
    // An older window can't take a read mark back, nor run ahead.
    must(await markRead(reader, id, 1));
    expect((await mine()).lastReadSeq).toBe(root.seq);
    must(await markRead(reader, id, 999_999));
    await say(w.ben, id, "3");
    expect(await mine()).toMatchObject({ unread: 1 });
    must(await updateSeat(reader, id, { mutedUntil: "2999-01-01T00:00:00.000Z" }));
    expect(await unreadBadge(reader.id)).toMatchObject({ unread: 0 });
    must(await updateSeat(reader, id, { mutedUntil: null, markedUnread: true }));
    expect(await unreadBadge(reader.id)).toMatchObject({ unread: 1 });
  });

  it("tells others who has read, unless either side keeps it private", async () => {
    const [x, y] = await Promise.all([person("Reads", w.acme.id), person("Hides", w.acme.id)]);
    const id = await direct(x, y);
    const message = await say(x, id, "seen?");
    await ear.clear();
    must(await markRead(y, id, message.seq));
    expect(await ear.to(x, "read")).toEqual([{ k: "read", c: id, u: y.id, s: message.seq }]);
    expect(must(await getConversation(x, id)).members.find((m) => m.id === y.id)!.lastReadSeq).toBe(message.seq);
    must(await saveSettings(y, { readReceipts: false }));
    const next = await say(x, id, "and now?");
    await ear.clear();
    must(await markRead(y, id, next.seq));
    expect(await ear.to(x, "read")).toEqual([]);
    expect(await ear.to(y, "read")).toHaveLength(1);
    expect(must(await getConversation(x, id)).members.find((m) => m.id === y.id)!.lastReadSeq).toBe(0);
    expect(must(await getConversation(y, id)).members.find((m) => m.id === x.id)!.lastReadSeq).toBe(0);
  });
});

describe("changing messages", () => {
  it("keeps versions of an edit, for its readers only", async () => {
    const id = await direct(w.ben, w.cara);
    const message = await say(w.ben, id, "first");
    expect(codeOf(await editMessage(w.cara, id, message.id, "hijack"))).toBe("forbidden");
    const edited = must(await editMessage(w.ben, id, message.id, "second"));
    expect(edited.editedAt).not.toBeNull();
    expect(must(await listVersions(w.cara, id, message.id)).map((v) => v.body)).toEqual(["first"]);
    expect(codeOf(await listVersions(w.olga, id, message.id))).toBe("not-found");
  });

  it("really deletes: text, versions, reactions, files and notifications", async () => {
    const id = await direct(w.ben, w.cara);
    const message = await say(w.ben, id, "delete this phrase");
    must(await editMessage(w.ben, id, message.id, "delete this phrase now"));
    must(await react(w.cara, id, message.id, "👍", true));
    expect((await notices(w.cara)).some((n) => n.body?.includes("phrase"))).toBe(true);
    expect(codeOf(await deleteMessage(w.cara, id, message.id))).toBe("forbidden");
    must(await deleteMessage(w.ben, id, message.id));
    await settled();
    const left = JSON.stringify([await prisma.chatMessage.findMany({ where: { id: message.id } }), await prisma.chatMessageVersion.findMany({ where: { messageId: message.id } }), await prisma.chatReaction.findMany({ where: { messageId: message.id } }), await prisma.notification.findMany({ where: { sourceItemId: message.id } })]);
    expect(left).not.toContain("phrase");
    expect(must(await searchMessages(w.cara, { q: "phrase", conversationId: id })).messages).toEqual([]);
    for (const again of [editMessage(w.ben, id, message.id, "x"), react(w.ben, id, message.id, "👍", true), deleteMessage(w.ben, id, message.id)]) expect(codeOf(await again)).toBe("not-found");
  });

  it("takes one reaction per person and emoji, and only emoji", async () => {
    const id = await direct(w.ben, w.cara);
    const message = await say(w.ben, id, "vote");
    await Promise.all([react(w.cara, id, message.id, "👍", true), react(w.cara, id, message.id, "👍", true), react(w.ben, id, message.id, "👍", true)]);
    expect(must(await getMessage(w.ben, id, message.id)).reactions).toMatchObject([{ emoji: "👍", count: 2, mine: true }]);
    must(await react(w.ben, id, message.id, "👍", false));
    expect(must(await getMessage(w.ben, id, message.id)).reactions).toMatchObject([{ count: 1, mine: false }]);
    for (const bad of ["<b>", "ok", "👍👍", ""]) expect(codeOf(await react(w.ben, id, message.id, bad, true))).toBe("invalid");
  });

  it("forwards text and files as a copy that calls nobody", async () => {
    const from = await direct(w.ben, w.cara);
    const to = await group(w.ben, [w.olga]);
    const message = await say(w.cara, from, `please ask <@${w.ben.id}>`);
    const copy = must(await forwardMessage(w.ben, from, message.id, to, { clientId: randomUUID(), comment: "see:" }));
    expect(copy).toMatchObject({ body: "see:\n\nplease ask @Ben Member", meta: { forwarded: { senderName: "Cara Member" } }, mentions: [] });
    expect(codeOf(await forwardMessage(w.olga, from, message.id, to, { clientId: randomUUID(), comment: "" }))).toBe("not-found");
    expect(codeOf(await forwardMessage(w.cara, from, message.id, to, { clientId: randomUUID(), comment: "" }))).toBe("not-found");
  });
});

describe("threads", () => {
  it("count, notify those involved, and stay out of the main list", async () => {
    const id = await group(w.ben, [w.cara, w.olga]);
    const root = await say(w.ben, id, "root");
    const reply = await say(w.cara, id, "reply", { threadRootId: root.id });
    await settled();
    expect((await notices(w.ben))[0]).toMatchObject({ kind: "thread", dedupeKey: `thread:${root.id}` });
    expect((await notices(w.olga)).some((n) => n.kind === "thread")).toBe(false);
    const both = await say(w.cara, id, "for all", { threadRootId: root.id, alsoInMain: true });
    const main = must(await listMessages(w.olga, id, {})).messages;
    expect(main.map((m) => m.id)).toContain(both.id);
    expect(main.map((m) => m.id)).not.toContain(reply.id);
    expect(main.find((m) => m.id === root.id)).toMatchObject({ replyCount: 2, threadPeople: [{ id: w.cara.id }] });
    const thread = must(await getThread(w.ben, id, root.id));
    expect(thread.replies.map((m) => m.body)).toEqual(["reply", "for all"]);
    expect(thread.following).toBe(true);
    must(await readThread(w.ben, id, root.id, both.seq));
    await settled();
    expect((await notices(w.ben)).some((n) => n.kind === "thread")).toBe(false);
    // Whoever stops following is left alone, also after the next reply.
    must(await follow(w.ben, id, root.id, false));
    await say(w.cara, id, "more", { threadRootId: root.id });
    expect((await notices(w.ben)).some((n) => n.kind === "thread")).toBe(false);
    expect(codeOf(await sendMessage(w.ben, id, { clientId: randomUUID(), body: "x", threadRootId: reply.id }))).toBe("not-found");
  });
});

describe("notifications and news", () => {
  it("make one entry per conversation, not one per message", async () => {
    const [x, y] = await Promise.all([person("Chatty", w.acme.id), person("Quiet", w.acme.id)]);
    const id = await direct(x, y);
    for (const text of ["one", "two", "three"]) await say(x, id, text);
    const rows = await notices(y);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "message", title: "Chatty", body: "three", href: `/communicate/${id}` });
    must(await markRead(y, id, 99));
    expect(await notices(y)).toEqual([]);
    await say(x, id, "four");
    expect(await notices(y)).toHaveLength(1);
    expect(await notices(x)).toEqual([]);
  });

  it("respect channels, mute and personal choices", async () => {
    const [p, q] = await Promise.all([person("P", w.acme.id), person("Q", w.acme.id)]);
    const id = must(await createChannel(p, w.acme.id, { name: `noise-${randomUUID().slice(0, 6)}`, description: "", visibility: "public", category: "general", userIds: [] })).id;
    must(await joinChannel(q, id));
    await say(p, id, "channel chatter");
    expect(await notices(q)).toEqual([]);
    await say(p, id, `<@${q.id}> look`);
    expect(await notices(q)).toMatchObject([{ kind: "mention" }]);
    await prisma.notification.deleteMany({ where: { userId: q.id } });
    must(await updateSeat(q, id, { mutedUntil: new Date(Date.now() + 60_000).toISOString() }));
    await say(p, id, `<@${q.id}> again`);
    expect(await notices(q)).toEqual([]);
    must(await updateSeat(q, id, { mutedUntil: null }));
    must(await saveSettings(q, { notifyMentions: false }));
    await say(p, id, `<@${q.id}> third`);
    expect(await notices(q)).toEqual([]);
  });

  it("carry no text and reach only the people in the conversation", async () => {
    const id = await group(w.ben, [w.cara]);
    await ear.clear();
    await say(w.ben, id, "confidential words");
    must(await typing(w.ben, id, null));
    await settled();
    expect(JSON.stringify(ear.heard)).not.toContain("confidential");
    expect(new Set(ear.heard.map((item) => item.to))).toEqual(new Set([w.ben.id, w.cara.id]));
    expect(await ear.to(w.ben, "typing")).toEqual([]);
    expect(await ear.to(w.cara, "typing")).toEqual([{ k: "typing", c: id, u: w.ben.id, t: null }]);
  });

  it("go to a topic nobody can guess, a new one each day", () => {
    const now = Date.parse("2026-12-23T12:00:00Z");
    expect(topicOf("a", now).topic).toMatch(/^chat-[\w-]{43}$/);
    expect(topicOf("a", now).topic).not.toBe(topicOf("b", now).topic);
    expect(topicOf("a", now).topic).not.toBe(topicOf("a", now + 86_400_000).topic);
    expect(topicOf("a", now).validUntil).toBe("2026-12-24T00:00:00.000Z");
  });

  it("push only to real push services", () => {
    for (const good of ["https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://web.push.apple.com/x"]) expect(isPushEndpoint(good)).toBe(true);
    for (const bad of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/", "https://googleapis.com.evil.example/x", "https://fcm.googleapis.com:8443/x", "nope"]) expect(isPushEndpoint(bad)).toBe(false);
  });
});

describe("files", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
  const upload = async (by: Person, conversationId: string, fileName: string, bytes: Uint8Array, mimeType: string) => {
    const permit = must(await beginUpload(by, conversationId, { fileName, sizeBytes: bytes.length, purpose: "file" }));
    disk.put(permit.uploadUrl, bytes, mimeType);
    return { id: permit.fileId, result: await completeUpload(by, permit.fileId) };
  };

  it("are checked by what arrived, not by what was promised", async () => {
    const id = await direct(w.ben, w.cara);
    for (const name of ["run.exe", "page.html", "image.svg", "noextension", "a.js"]) expect(codeOf(await beginUpload(w.ben, id, { fileName: name, sizeBytes: 10, purpose: "file" }))).toBe("invalid");
    expect(codeOf(await beginUpload(w.ben, id, { fileName: "a.png", sizeBytes: 51 * 1024 * 1024, purpose: "file" }))).toBe("invalid");
    const fake = await upload(w.ben, id, "a.png", Buffer.from("<html><script>alert(1)</script></html>"), "image/png");
    expect(codeOf(fake.result)).toBe("invalid");
    await settled();
    expect([...disk.files.keys()].some((key) => key.includes(fake.id))).toBe(false);
    expect(codeOf((await upload(w.ben, id, "b.png", png, "text/html")).result)).toBe("invalid");
    expect(codeOf(await completeUpload(w.ben, must(await beginUpload(w.ben, id, { fileName: "never.png", sizeBytes: 5, purpose: "file" })).fileId))).toBe("invalid");
    expect(codeOf(await beginUpload(w.olga, id, { fileName: "a.png", sizeBytes: 5, purpose: "file" }))).toBe("not-found");
  });

  it("open only for those who can see the message", async () => {
    const id = await direct(w.ben, w.cara);
    const { id: fileId, result } = await upload(w.ben, id, "../../photo.png", png, "image/png");
    expect(must(result)).toMatchObject({ name: "photo.png", preview: "image" });
    expect(codeOf(await openFile(w.cara, fileId, false))).toBe("not-found");
    expect(codeOf(await sendMessage(w.cara, id, { clientId: randomUUID(), body: "stolen", fileIds: [fileId] }))).toBe("invalid");
    const clientId = randomUUID();
    const sent = await Promise.all([1, 2].map(() => sendMessage(w.ben, id, { clientId, body: "", fileIds: [fileId] })));
    expect(new Set(sent.map((r) => must(r).id)).size).toBe(1);
    expect(must(await openFile(w.cara, fileId, false))).toMatch(/for=60$/);
    expect(must(await openFile(w.cara, fileId, true))).toMatch(/as=photo\.png$/);
    expect(codeOf(await openFile(w.olga, fileId, false))).toBe("not-found");
    expect(must(await listFiles(w.cara, id, { kind: "media" })).files.map((f) => f.id)).toEqual([fileId]);
    expect(must(await searchMessages(w.cara, { q: "photo", conversationId: id })).messages).toHaveLength(1);

    // A forwarded file lives on by itself.
    const other = await direct(w.ben, w.olga);
    const copy = must(await forwardMessage(w.ben, id, must(sent[0]!).id, other, { clientId: randomUUID(), comment: "" }));
    expect(codeOf(await removeFile(w.cara, fileId))).toBe("forbidden");
    must(await removeFile(w.ben, fileId));
    await settled();
    expect(codeOf(await openFile(w.cara, fileId, false))).toBe("not-found");
    expect(must(await getMessage(w.cara, id, must(sent[0]!).id)).deletedAt).not.toBeNull();
    expect(codeOf(await openFile(w.olga, copy.files[0]!.id, false))).toBe("ok");
    expect([...disk.files.keys()].some((key) => key.includes(fileId))).toBe(false);
  });

  it("respect the quota and are cleared when nobody sends them", async () => {
    const org = await prisma.organization.create({ data: { name: "Small", personal: false } });
    const [a, b] = await Promise.all([person("A", org.id, "owner"), person("B", org.id)]);
    await prisma.chatPolicy.create({ data: { organizationId: org.id, storageQuotaMb: 1 } });
    const id = must(await openDirect(a, org.id, b.id)).id;
    expect(codeOf(await beginUpload(a, id, { fileName: "big.zip", sizeBytes: 2 * 1024 * 1024, purpose: "file" }))).toBe("invalid");
    const { id: fileId } = await upload(a, id, "left.png", png, "image/png");
    await prisma.chatFile.update({ where: { id: fileId }, data: { createdAt: new Date(Date.now() - 25 * 3_600_000) } });
    expect(await clearFiles()).toBeGreaterThan(0);
    expect(await prisma.chatFile.count({ where: { id: fileId } })).toBe(0);
  });
});

describe("presence", () => {
  it("follows from signs of life, calls, and what the person chose", async () => {
    const now = new Date();
    const at = (seconds: number) => new Date(now.getTime() - seconds * 1000);
    const profile = (more: object) => ({ availability: "auto", availabilityUntil: null, lastSeenAt: at(10), lastActiveAt: at(10), ...more });
    expect(stateOf(null, null, now)).toBe("offline");
    expect(stateOf(profile({}), null, now)).toBe("online");
    expect(stateOf(profile({ lastActiveAt: at(400) }), null, now)).toBe("away");
    expect(stateOf(profile({ lastSeenAt: at(200) }), null, now)).toBe("offline");
    expect(stateOf(profile({ availability: "dnd" }), null, now)).toBe("dnd");
    expect(stateOf(profile({ availability: "dnd", availabilityUntil: at(1) }), null, now)).toBe("online");
    expect(stateOf(profile({}), "in-call", now)).toBe("in-call");
    expect(stateOf(profile({ availability: "offline" }), "in-meeting", now)).toBe("offline");
  });

  it("keeps the last activity private if asked", async () => {
    must(await heartbeat(w.cara, true));
    expect(must(await presenceOf(w.ben, [w.cara.id]))).toMatchObject([{ state: "online", lastActiveAt: expect.any(String) }]);
    must(await saveSettings(w.cara, { shareLastActive: false, statusText: "Focusing", statusUntil: new Date(Date.now() + 60_000).toISOString() }));
    expect(must(await presenceOf(w.ben, [w.cara.id]))).toMatchObject([{ lastActiveAt: null, statusText: "Focusing" }]);
    must(await saveSettings(w.cara, { statusUntil: new Date(Date.now() - 1000).toISOString() }));
    expect(must(await presenceOf(w.ben, [w.cara.id]))).toMatchObject([{ statusText: "" }]);
  });
});

it("retention deletes what is too old, and only where it was set", async () => {
  const org = await prisma.organization.create({ data: { name: "Forgetful", personal: false } });
  const [a, b] = await Promise.all([person("A2", org.id, "owner"), person("B2", org.id)]);
  const id = must(await openDirect(a, org.id, b.id)).id;
  const [old, recent] = [await say(a, id, "ancient words"), await say(a, id, "recent words")];
  const elsewhere = await say(w.ben, await direct(w.ben, w.cara), "ancient too");
  await prisma.chatMessage.updateMany({ where: { id: { in: [old.id, elsewhere.id] } }, data: { createdAt: new Date(Date.now() - 40 * 86_400_000) } });
  await prisma.chatPolicy.create({ data: { organizationId: org.id, retentionDays: 30 } });
  expect(await applyRetention()).toBe(1);
  expect(await prisma.chatMessage.findMany({ where: { id: { in: [old.id, recent.id, elsewhere.id] } }, orderBy: { seq: "asc" }, select: { id: true, body: true } })).toEqual(expect.arrayContaining([{ id: old.id, body: "" }, { id: recent.id, body: "recent words" }, { id: elsewhere.id, body: "ancient too" }]));
});
