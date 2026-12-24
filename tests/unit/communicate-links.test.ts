import { beforeAll, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { createGroup, listConversations, openDirect } from "@/lib/server/communicate/conversations";
import { settled } from "@/lib/server/communicate/events";
import { discussMeeting, meetFromConversation, meetingTalk } from "@/lib/server/communicate/meetings";
import { markRead } from "@/lib/server/communicate/messages";
import { loadHome } from "@/lib/server/home";
import { getRelationshipTimeline } from "@/lib/server/people/timeline";
import { codeOf, listen, must, person, say, world, type Person } from "./communicate-fixtures";

/** Communicate as seen from Home, Meetings and People. */

let w: Awaited<ReturnType<typeof world>>;
let ear: ReturnType<typeof listen>;
beforeAll(async () => {
  ear = listen();
  w = await world();
});

it("refreshes one entry of the list, and nothing of somebody else's", async () => {
  const [a, b] = await Promise.all([person("One", w.acme.id), person("Two", w.acme.id)]);
  const first = must(await openDirect(a, w.acme.id, b.id)).id;
  const second = must(await createGroup(a, w.acme.id, { name: "Both", description: "", userIds: [b.id, w.cara.id] })).id;
  const [x, y] = [await say(a, first, "hello"), await say(a, second, "all")];
  await ear.clear();
  expect(must(await listConversations(b, w.acme.id, first)).map((row) => row.id)).toEqual([first]);
  await settled();
  const seats = await prisma.chatMember.findMany({ where: { userId: b.id, conversationId: { in: [first, second] } }, select: { conversationId: true, deliveredSeq: true } });
  expect(seats.find((seat) => seat.conversationId === first)!.deliveredSeq).toBe(x.seq);
  expect(seats.find((seat) => seat.conversationId === second)!.deliveredSeq).toBeLessThan(y.seq);
  expect(await ear.to(a, "delivered")).toEqual([{ k: "delivered", c: first, u: b.id, s: x.seq }]);
  expect(must(await listConversations(w.dan, w.rival.id, first))).toEqual([]);
});

it("gives a meeting one conversation, for the people in it", async () => {
  const start = must(await createGroup(w.ben, w.acme.id, { name: "Origin", description: "", userIds: [w.cara.id, w.olga.id] })).id;
  const { meetingId } = must(await meetFromConversation(w.ben, start, { title: "Roadmap", durationMinutes: 30, timeZone: "UTC", agenda: [] }));
  expect(must(await meetingTalk(w.cara, meetingId, w.acme.id))).toMatchObject({ conversation: { id: start }, people: 2, hasResults: false });
  expect(must(await discussMeeting(w.cara, meetingId, w.acme.id)).id).toBe(start);
  // Without a link, the first person asking makes the group and the second finds it.
  await prisma.meetingRecord.update({ where: { id: meetingId }, data: { chatConversationId: null } });
  const made = must(await discussMeeting(w.cara, meetingId, w.acme.id)).id;
  expect(made).not.toBe(start);
  expect(must(await discussMeeting(w.ben, meetingId, w.acme.id)).id).toBe(made);
  expect((await prisma.chatMember.findMany({ where: { conversationId: made } })).map((seat) => seat.userId).sort()).toEqual([w.ben.id, w.cara.id, w.olga.id].sort());
  expect(codeOf(await meetingTalk(w.dan, meetingId, w.rival.id))).toBe("not-found");
  expect(codeOf(await discussMeeting(w.dan, meetingId, w.rival.id))).toBe("not-found");
});

it("shows direct chats in the history with a person, never group talk or somebody else's", async () => {
  const [a, b] = await Promise.all([person("Ann", w.acme.id), person("Bob", w.acme.id)]);
  const id = must(await openDirect(a, w.acme.id, b.id)).id;
  const first = await say(a, id, "secret words");
  await say(b, id, "more");
  await say(a, must(await createGroup(a, w.acme.id, { name: "Others", description: "", userIds: [b.id, w.cara.id] })).id, "group words");
  const history = async (viewer: Person, email: string) => {
    const contact = await prisma.contact.create({ data: { userId: viewer.id, name: "Contact", emailAddress: email }, include: { affiliations: { include: { organization: true } } } });
    return (await getRelationshipTimeline(viewer, { contact, emails: [email] } as never, { types: ["chat"] })).events;
  };
  const events = await history(a, b.email);
  expect(events).toMatchObject([{ type: "chat", title: "2 messages", href: `/communicate/${id}?message=${first.id}` }]);
  expect(JSON.stringify(events)).not.toContain("words");
  expect(await history(w.cara, b.email)).toEqual([]);
  expect(await history(w.dan, b.email)).toEqual([]);
});

it("shows waiting chats on Home, until they are read", async () => {
  const [a, b] = await Promise.all([person("Asks", w.acme.id), person("Reads", w.acme.id)]);
  const id = must(await openDirect(a, w.acme.id, b.id)).id;
  const { seq } = await say(a, id, "Can you check this?");
  await settled();
  const mine = async () => {
    const part = await loadHome({ id: b.id, email: b.email, name: b.name, organization: { id: w.acme.id, name: w.acme.name, personal: false }, role: "member" }).parts.messages;
    if (!part.ok) throw new Error("Messages didn't load");
    return part.data;
  };
  expect(await mine()).toMatchObject({ chatUnread: 1, rows: [{ source: "chat", id, title: a.name, preview: "Can you check this?", unread: 1 }] });
  must(await markRead(b, id, seq));
  expect(await mine()).toMatchObject({ chatUnread: 0, rows: [{ id, unread: 0 }] });
});
