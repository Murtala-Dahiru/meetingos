import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { homeClock } from "@/lib/home/clock";
import type { HomeData, Part, PartName } from "@/lib/home/model";
import { createEvent } from "@/lib/server/calendar/operations";
import { createGroup, openDirect } from "@/lib/server/communicate/conversations";
import { prisma } from "@/lib/server/db";
import { loadHome, type HomeViewer } from "@/lib/server/home";
import { briefingSources } from "@/lib/server/home/briefing";
import { homeContext } from "@/lib/server/home/context";
import { listen, must, person, say, world, type Person } from "./communicate-fixtures";

/** Whose records Home shows, to whom, and what happens when a part fails. */

const HOUR = 3_600_000;
// Noon, so that "today" is the same day at any hour the tests run.
const NOON = new Date(`${new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)}T12:00:00Z`);
const inHours = (hours: number) => new Date(NOON.getTime() + hours * HOUR);

let w: Awaited<ReturnType<typeof world>>;
beforeAll(async () => {
  listen();
  w = await world();
});
afterAll(() => prisma.$disconnect());

const viewer = (who: Person, role: HomeViewer["role"] = "member", organization: { id: string; name: string; personal: boolean } = w.acme): HomeViewer => ({
  id: who.id, email: who.email.toLowerCase(), name: who.name, role, organization: { id: organization.id, name: organization.name, personal: organization.personal },
});
const need = <T>(part: Part<T>): T => {
  if (!part.ok) throw new Error("This part didn't load");
  return part.data;
};
async function home(who: HomeViewer, now = NOON): Promise<HomeData> {
  const { parts } = loadHome(who, now);
  const [day, focus, messages, insights, activity] = await Promise.all([parts.day, parts.focus, parts.messages, parts.insights, parts.activity]);
  return { day: need(day), focus: need(focus), messages: need(messages), insights: need(insights), activity: need(activity) };
}

async function meeting(organizer: Person, title: string, from: number, hours: number, invited: Person[] = [], more: object = {}) {
  const made = await createEvent(organizer.id, {
    title, timeZone: "UTC", startUtc: inHours(from).toISOString(), endUtc: inHours(from + hours).toISOString(),
    participants: invited.map((guest) => ({ name: guest.name, emailAddress: guest.email })), ...more,
  });
  if (!made.ok) throw new Error(made.message);
  const eventId = made.data.eventId;
  const record = await prisma.meetingRecord.upsert({
    where: { calendarEventId: eventId },
    create: { calendarEventId: eventId, userId: organizer.id, organizationId: w.acme.id, title, scheduledStartUtc: inHours(from) },
    update: { organizationId: w.acme.id },
  });
  return { eventId, id: record.id };
}
const action = (meetingRecordId: string, title: string, more: object = {}) => prisma.meetingAction.create({ data: { meetingRecordId, title, status: "assigned", ...more } });
const answer = (eventId: string, who: Person, rsvp: string) => prisma.eventParticipant.updateMany({ where: { eventId, emailAddress: { equals: who.email, mode: "insensitive" } }, data: { rsvp } });

describe("what one person's Home holds", () => {
  it("is never another person's, inside or outside the organization", async () => {
    const secret = `quillon-${randomUUID().slice(0, 6)}`;
    const [owner, peer] = await Promise.all([person("Secret Owner", w.acme.id, "owner"), person("Secret Peer", w.acme.id)]);
    const { id } = await meeting(owner, `${secret} meeting`, 2, 1, [peer]);
    const chat = must(await openDirect(owner, w.acme.id, peer.id)).id;
    await Promise.all([
      action(id, `${secret} action`, { ownerId: peer.id, dueAt: inHours(-50) }),
      prisma.meetingDecision.create({ data: { meetingRecordId: id, title: `${secret} decision`, status: "pending-approval" } }),
      prisma.followUp.create({ data: { userId: peer.id, origin: "user", title: `${secret} reminder`, dueAt: inHours(-30) } }),
      prisma.contact.create({ data: { userId: peer.id, name: `${secret} contact`, emailAddress: `${secret}@guest.test`, lastInteractionAt: inHours(-20) } }),
      say(owner, chat, `${secret} message`),
    ]);

    // Proves the record is there to be found.
    const [seen, decided] = await Promise.all([home(viewer(peer)), home(viewer(owner, "owner"))]);
    for (const part of [seen.day, seen.focus, seen.messages, seen.activity]) expect(JSON.stringify(part)).toContain(secret);
    expect(decided.focus.items.map((item) => item.title)).toContain(`${secret} decision`);
    expect(seen.focus.items.map((item) => item.title)).not.toContain(`${secret} decision`);
    expect(JSON.stringify(decided)).not.toContain(`${secret} reminder`);

    // A colleague, an administrator of the same organization, another tenant, and nobody's member.
    for (const other of [viewer(w.cara), viewer(w.olga, "owner"), viewer(w.dan, "owner", w.rival), viewer(w.gina)]) {
      expect(JSON.stringify(await home(other))).not.toContain(secret);
    }
  });

  it("doesn't take over what somebody with the same name was given", async () => {
    const [host, first, second, alone] = await Promise.all([person("Host One", w.acme.id), person("Sam Same", w.acme.id), person("Sam Same", w.acme.id), person("Only One", w.acme.id)]);
    const { id } = await meeting(host, "Names", 3, 1, [first, second, alone]);
    await Promise.all([
      action(id, "by account", { ownerId: second.id, ownerName: "Sam Same" }),
      action(id, "by unclear name", { ownerName: "Sam Same" }),
      action(id, "by clear name", { ownerName: "only one" }),
    ]);
    const titles = async (who: Person) => (await homeContext(viewer(who), NOON).commitments()).map((item) => item.title);
    expect(await titles(first)).toEqual([]);
    expect(await titles(second)).toEqual(["by account"]);
    expect(await titles(alone)).toEqual(["by clear name"]);
  });

  it("keeps internal actions from guests of another organization, unless they are theirs", async () => {
    const [host, member, outsider] = await Promise.all([person("Inner Host", w.acme.id), person("Inner Member", w.acme.id), person("Outer Guest", w.rival.id)]);
    const { id } = await meeting(host, "With a client", 1, 1, [member, outsider]);
    await Promise.all([
      action(id, "Internal margin", { visibility: "internal" }),
      action(id, "Internal by name", { visibility: "internal", ownerName: outsider.name }),
      action(id, "Open point"),
      action(id, "Internal but assigned", { visibility: "internal", ownerId: outsider.id }),
    ]);
    const [inside, outside] = await Promise.all([home(viewer(member)), home(viewer(outsider, "member", w.rival))]);
    expect(inside.day.next).toMatchObject({ title: "With a client", openActionCount: 4 });
    expect(outside.day.next).toMatchObject({ title: "With a client", openActionCount: 1, openActions: [{ title: "Open point" }], canPrepare: false });
    expect(outside.focus.commitments.map((item) => item.title)).toEqual(["Internal but assigned"]);
    expect(JSON.stringify(outside)).not.toMatch(/Internal margin|Internal by name/);
  });

  it("follows the active organization for chats, and the person for the calendar", async () => {
    const both = await person("Two Orgs", w.acme.id);
    const colleague = await person("Rival Colleague", w.rival.id);
    await prisma.membership.create({ data: { userId: both.id, organizationId: w.rival.id, role: "member" } });
    await meeting(both, "Shared calendar", 2, 1);
    const [a, b] = await Promise.all([openDirect(w.ben, w.acme.id, both.id), openDirect(colleague, w.rival.id, both.id)]);
    await Promise.all([say(w.ben, must(a).id, "from acme"), say(colleague, must(b).id, "from rival")]);
    const [atAcme, atRival] = await Promise.all([home(viewer(both)), home(viewer(both, "member", w.rival))]);
    expect(atAcme.messages.rows.map((row) => row.preview)).toEqual(["from acme"]);
    expect(atRival.messages.rows.map((row) => row.preview)).toEqual(["from rival"]);
    for (const seen of [atAcme, atRival]) expect(seen.day.next?.title).toBe("Shared calendar");
  });
});

describe("the day", () => {
  it("leaves out declined events, and offers unanswered ones for an answer", async () => {
    const [host, guest] = await Promise.all([person("Day Host", w.acme.id), person("Day Guest", w.acme.id)]);
    const [no, open, far] = await Promise.all([meeting(host, "Declined", 1, 1, [guest]), meeting(host, "Unanswered", 3, 1, [guest]), meeting(host, "Next month", 24 * 40, 1, [guest])]);
    await answer(no.eventId, guest, "declined");
    const seen = await home(viewer(guest));
    expect(seen.day.events.map((event) => event.title)).toEqual(["Unanswered"]);
    expect(seen.day.next?.title).toBe("Unanswered");
    expect(seen.focus.items.filter((item) => item.kind === "invitation").map((item) => [item.title, item.from, item.eventId])).toEqual([["Unanswered", "Day Host", open.eventId], ["Next month", "Day Host", far.eventId]]);
    await Promise.all([answer(open.eventId, guest, "accepted"), answer(far.eventId, guest, "accepted")]);
    expect((await home(viewer(guest))).focus.items).toEqual([]);
  });

  it("has the hours of the saved time zone, and all-day events on their own date", async () => {
    const who = await person("Far East", w.acme.id);
    await prisma.schedulingPreference.create({ data: { userId: who.id, timeZone: "Asia/Tokyo", timeZoneSetAt: new Date(), bookingSlug: `east-${randomUUID().slice(0, 8)}` } });
    const date = NOON.toISOString().slice(0, 10);
    // 12:00 UTC is 21:00 in Tokyo; three hours later begins the next day there.
    await Promise.all([meeting(who, "Late evening", 2, 0.5), meeting(who, "After midnight", 4, 1), meeting(who, "All day", 0, 1, [], { isAllDay: true, startUtc: `${date}T00:00:00.000Z`, endUtc: new Date(Date.parse(`${date}T00:00:00Z`) + 24 * HOUR).toISOString() })]);
    const { day } = await home(viewer(who));
    expect([day.dayStartUtc, day.dayEndUtc]).toEqual([inHours(-21).toISOString(), inHours(3).toISOString()]);
    expect(day.events.map((event) => event.title).sort()).toEqual(["All day", "Late evening"]);
    expect(day.upcoming.map((event) => event.title)).toEqual(["After midnight"]);
  });

  it("goes on to the next meeting when one ended early", async () => {
    const host = await person("Early End", w.acme.id);
    const [first] = await Promise.all([meeting(host, "Ended early", -0.5, 2, [w.ben]), meeting(host, "Afterwards", 2, 1, [w.ben])]);
    expect((await home(viewer(host))).day.next?.title).toBe("Ended early");
    await prisma.meetingRecord.update({ where: { id: first.id }, data: { status: "completed" } });
    expect((await home(viewer(host))).day.next?.title).toBe("Afterwards");
  });
});

describe("what needs the user", () => {
  it("keeps proposals of the assistant and promises of others apart from own work", async () => {
    const me = await person("Busy Bee", w.acme.id);
    const { id } = await meeting(me, "Planning", -30, 1);
    await Promise.all([
      action(id, "heard by the assistant", { ownerId: me.id, status: "proposed", source: "assistant", dueAt: inHours(-40) }),
      action(id, "mine and late", { ownerId: me.id, creatorId: me.id, dueAt: inHours(-40) }),
      prisma.followUp.create({ data: { userId: me.id, origin: "user", direction: "theirs", title: "they owe me", dueAt: inHours(-40) } }),
      prisma.followUp.create({ data: { userId: me.id, origin: "ai-suggested", title: "suggested", dueAt: inHours(-40) } }),
      prisma.followUp.create({ data: { userId: me.id, origin: "user", title: "snooze ran out", status: "snoozed", snoozedUntil: inHours(-1), dueAt: inHours(-40) } }),
      prisma.followUp.create({ data: { userId: me.id, origin: "user", title: "still snoozed", status: "snoozed", snoozedUntil: inHours(9), dueAt: inHours(-40) } }),
    ]);
    const { focus, insights } = await home(viewer(me));
    expect(focus.items.map((item) => item.title).sort()).toEqual(["mine and late", "snooze ran out"]);
    expect(focus.counts).toMatchObject({ overdue: 2, others: 1, waiting: 3 });
    expect(insights.items.filter((item) => item.kind === "owed" || item.kind === "suggestion").map((item) => item.title).sort()).toEqual(["Still waiting: they owe me", "suggested"]);
  });

  it("lists a mention once, there and not again under messages", async () => {
    const [me, other] = await Promise.all([person("Called Upon", w.acme.id), person("Caller", w.acme.id)]);
    const group = must(await createGroup(other, w.acme.id, { name: "Launch", description: "", userIds: [me.id, w.ben.id] })).id;
    await say(other, group, `<@${me.id}> can you look?`);
    const { focus, messages } = await home(viewer(me));
    expect(focus.items).toMatchObject([{ kind: "mention", href: `/communicate/${group}`, from: "Caller in Launch" }]);
    expect(messages.rows).toEqual([]);
    expect(messages.chatUnread).toBe(1);
  });
});

describe("the organization", () => {
  it("tells invitations and running meetings only to roles that manage them", async () => {
    await prisma.organizationInvitation.create({ data: { organizationId: w.acme.id, email: "new@guest.test", tokenHash: randomUUID(), expiresAt: inHours(72) } });
    const [owner, admin, member] = await Promise.all([home(viewer(w.olga, "owner")), home(viewer(w.olga, "admin")), home(viewer(w.ben))]);
    expect(owner.activity.organization).toMatchObject({ name: w.acme.name, invitations: { open: 1 }, running: 0 });
    expect(admin.activity.organization?.invitations?.open).toBe(1);
    expect(member.activity.organization).toMatchObject({ invitations: null, running: null });
    expect(JSON.stringify(owner)).not.toContain("new@guest.test");
    expect((await home(viewer(w.dan, "owner", w.rival))).activity.organization).toMatchObject({ name: w.rival.name, invitations: { open: 0 } });
    expect((await home(viewer(w.ben, "owner", { id: "none", name: "Personal", personal: true }))).activity.organization).toBeNull();
  });
});

it("is empty for somebody who has just arrived, not broken", async () => {
  const seen = await home(viewer(await person("Brand New")));
  expect(seen.day).toMatchObject({ events: [], next: null, upcoming: [], live: [] });
  expect(seen.focus).toMatchObject({ items: [], commitments: [] });
  expect(seen.messages).toMatchObject({ rows: [], chatUnread: 0, mailUnread: 0, mailConnected: false });
  expect([seen.insights.items, seen.activity.people, seen.activity.outcomes]).toEqual([[], [], []]);
});

it("loses only the part that fails", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const broken = vi.spyOn(prisma.meetingDecision, "findMany").mockRejectedValue(new Error("no connection") as never);
  const { parts } = loadHome(viewer(w.ben), NOON);
  const names: PartName[] = ["day", "focus", "messages", "insights", "activity"];
  const loaded = await Promise.all(names.map(async (name) => (await parts[name]).ok));
  broken.mockRestore();
  quiet.mockRestore();
  expect(Object.fromEntries(names.map((name, index) => [name, loaded[index]]))).toEqual({ day: true, focus: false, messages: true, insights: true, activity: true });
});

it("briefs only from what the page shows", async () => {
  const me = await person("Briefed", w.acme.id);
  const { id } = await meeting(me, "Board call", 2, 1, [w.ben]);
  await action(id, "Send the numbers", { ownerId: me.id, creatorId: me.id, dueAt: inHours(-30) });
  const sources = briefingSources(await home(viewer(me)), homeClock("UTC", false, NOON.getTime()), NOON.getTime());
  expect(sources.map((source) => [source.ref, source.label, source.title])).toEqual([["S1", "Calendar", "Board call"], ["S2", "Needs you", "Send the numbers"]]);
  expect(sources[0]).toMatchObject({ href: expect.stringContaining(id), excerpt: expect.stringContaining("Today, 14:00 to 15:00") });
  expect(briefingSources({ day: null, focus: null, messages: null, insights: null }, homeClock("UTC", false, NOON.getTime()), NOON.getTime())).toEqual([]);
});
