/**
 * A day of made-up work for the demo account, for the product pictures:
 *
 *   node scripts/e2e/sample-day.mjs preview_<name>
 *
 * Sign in to Demo Mode on that preview once before. Running it again replaces
 * what it made. Every name is invented.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";

const schema = process.argv[2] ?? "";
if (!/^preview_[a-z0-9_]+$/.test(schema)) throw new Error("Name a preview_* schema.");
const url = new URL(readFileSync(new URL("../../.env", import.meta.url), "utf8").match(/^DIRECT_URL="?([^"\r\n]+)/m)[1]);
url.searchParams.set("schema", schema);
url.searchParams.set("connection_limit", "3");
const db = new PrismaClient({ datasources: { db: { url: url.toString() } } });

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** A real place where it is ten or eleven in the morning now. */
export const zoneNow = () => ["America/New_York", "Europe/London", "Europe/Berlin", "Asia/Dubai", "Asia/Tokyo", "Australia/Sydney", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/Sao_Paulo", "Asia/Bangkok", "Asia/Singapore", "Pacific/Auckland", "Asia/Dhaka", "Asia/Karachi", "Africa/Nairobi", "Pacific/Honolulu", "America/Anchorage"].find((timeZone) => ["10", "11"].includes(new Date().toLocaleString("en-GB", { timeZone, hour: "2-digit" }))) ?? "Europe/London";

try {
  const zone = zoneNow();
  const me = await db.user.update({ where: { email: "demo@meetingos.dev" }, data: { name: "Maya Laurent" } });
  await db.schedulingPreference.updateMany({ where: { userId: me.id }, data: { timeZone: zone, timeZoneSetAt: new Date() } });
  await db.organization.deleteMany({ where: { createdById: me.id, personal: false, name: "Halden Studio" } });
  await db.user.deleteMany({ where: { email: { endsWith: "@halden.example" } } });
  const team = [["Tom Lindqvist", "Product design"], ["Amara Bello", "Customer success"], ["Priya Nair", "Engineering"]].map(([name, title]) => ({ id: randomUUID(), name, title, email: `${name.split(" ")[0].toLowerCase()}@halden.example` }));
  await db.user.createMany({ data: team.map(({ title: _title, ...person }) => ({ ...person, emailVerifiedAt: new Date() })) });
  const org = await db.organization.create({ data: { name: "Halden Studio", createdById: me.id, memberships: { create: [{ userId: me.id, role: "owner", title: "Client lead" }, ...team.map((person) => ({ userId: person.id, title: person.title }))] } } });
  const [tom, amara, priya] = team;

  // The meetings of the day, one that is over, and what came out of them.
  const half = Math.ceil((Date.now() + 20 * 60_000) / (HOUR / 2)) * (HOUR / 2);
  const meeting = async (title, start, minutes, more = {}, guests = []) =>
    db.meetingRecord.create({
      data: {
        user: { connect: { id: me.id } }, organization: { connect: { id: org.id } }, title, scheduledStartUtc: new Date(start), ...more,
        calendarEvent: { create: { ownerUserId: me.id, orgId: org.id, title, description: more.purpose ?? "", videoProvider: "meetingos", startUtc: new Date(start), endUtc: new Date(start + minutes * 60_000), timeZone: zone, participants: { create: guests.map(([name, emailAddress]) => ({ name, emailAddress, rsvp: "accepted", rsvpSource: "meetingos" })) } } },
      },
    });
  // The sample calendar account names itself in every title; these pictures have their own week.
  await db.calendarEvent.deleteMany({ where: { ownerUserId: me.id } });
  await db.calendarAccount.deleteMany({ where: { userId: me.id } });
  const sarah = ["Sarah Chen", "sarah.chen@meridianhealth.com"], david = ["David Okafor", "d.okafor@northwind-logistics.com"];
  const inside = team.map((person) => [person.name, person.email]);
  const over = await meeting("Meridian discovery call", half - 6 * DAY, 45, { status: "completed", purpose: "Learn what Meridian needs from a pilot.", meetingKind: "client" }, [sarah, david]);
  const next = await meeting("Meridian pilot: go or no-go", half, 45, { purpose: "Agree the scope, price and start date so Sarah can take the proposal to her board on Friday.", meetingKind: "client" }, [sarah, david, inside[0], inside[1]]);
  await meeting("Stand-up", half - 2 * HOUR, 15, { status: "completed" }, inside);
  await meeting("Product weekly", half + 2 * HOUR, 55, { purpose: "Pick what ships next week." }, inside);
  await meeting("Design review: booking page", half + 3.5 * HOUR, 45, {}, [inside[0]]);

  const day = new Date(half).getUTCDay();
  const week = [["Quarter planning", 1, 0, 90], ["1:1 with Amara", 1, 4, 30], ["Northwind check-in", 2, 0.5, 45], ["Interview: product designer", 2, 3, 60], ["Stand-up", 3, -1, 15], ["Roadmap review", 3, 2, 60], ["Stand-up", 5, -1, 15], ["Pilot kick-off", 5, 1, 60], ["Week in review", 5, 4, 30], ["Stand-up", 4, -1, 15], ["Customer call: Atlas", 4, 1.5, 45]];
  for (const [title, weekday, hours, minutes] of week) if (weekday !== day) await meeting(title, half + (weekday - day) * DAY + hours * HOUR, minutes, weekday < day ? { status: "completed" } : {}, inside.slice(0, 2));

  const agenda = (record, items, status) => db.meetingAgendaItem.createMany({ data: items.map(([title, presenterName, timeAllocationMin], position) => ({ meetingRecordId: record.id, position, title, presenterName, timeAllocationMin, status })) });
  await agenda(over, [["Current tools", "Sarah Chen", 15], ["What a good pilot looks like", "Sarah Chen", 20], ["Next steps", "Maya Laurent", 10]], "done");
  await agenda(next, [["What the pilot has to prove", "Sarah Chen", 10], ["Data residency and sign-on", "Priya Nair", 10], ["Price and start date", "Maya Laurent", 15], ["Who does what by Friday", "Amara Bello", 10]], "planned");
  await db.meetingDecision.createMany({ data: [
    { meetingRecordId: over.id, title: "Pilot with the customer success team first", rationale: "They have the most client meetings and the clearest follow-up problem.", description: "They have the most client meetings and the clearest follow-up problem.", ownerId: me.id, ownerName: me.name, status: "approved", decidedAt: new Date(half - 6 * DAY) },
    { meetingRecordId: over.id, title: "Security review before contract", ownerName: "Sarah Chen", status: "approved", decidedAt: new Date(half - 6 * DAY) },
  ] });
  const mine = { ownerId: me.id, ownerName: me.name, status: "accepted" };
  await db.meetingAction.createMany({ data: [
    { meetingRecordId: over.id, title: "Send the revised proposal", dueAt: new Date(half - DAY), ...mine },
    { meetingRecordId: over.id, title: "Share the security questionnaire", ownerName: "David Okafor", status: "completed", completedAt: new Date(half - 4 * DAY) },
    { meetingRecordId: over.id, title: "Name the pilot team", ownerName: "Sarah Chen", status: "accepted", dueAt: new Date(half + DAY) },
    { meetingRecordId: next.id, title: "Confirm the pilot price with finance", dueAt: new Date(half + 5 * HOUR), ...mine },
    { meetingRecordId: next.id, title: "Send the data residency answer to David", dueAt: new Date(half + 6 * HOUR), ...mine },
  ] });
  await db.meetingOutcome.create({ data: { meetingRecordId: over.id, reviewedAt: new Date(half - 6 * DAY + HOUR), summary: "Meridian wants one place for client calls and the follow-up after them. They will run a pilot with the customer success team if security review passes before the end of the month." } });
  await db.meetingRoom.create({ data: { meetingRecordId: over.id, providerRoomId: `sample-${randomUUID()}`, status: "ended", endedAt: new Date(half - 6 * DAY + 45 * 60_000), participants: { create: [["Maya Laurent", "host", me.id], ["Sarah Chen", "participant"], ["David Okafor", "participant"]].map(([name, role, userId]) => ({ name, role, userId, guestKey: userId ? null : randomUUID(), joinedAt: new Date(half - 6 * DAY), leftAt: new Date(half - 6 * DAY + 45 * 60_000) })) } } });

  // Two booking links.
  await db.meetingType.deleteMany({ where: { userId: me.id } });
  await db.meetingType.createMany({ data: [
    { userId: me.id, slug: "intro-call", name: "Intro call", durationMinutes: 30, isActive: true, videoProvider: "meetingos", description: "A first conversation about what you need.", sortOrder: 0 },
    { userId: me.id, slug: "working-session", name: "Working session", durationMinutes: 60, isActive: true, videoProvider: "meetingos", description: "An hour to go through your material together.", sortOrder: 1 },
  ] });
  await db.schedulingPreference.updateMany({ where: { userId: me.id }, data: { bookingSlug: "maya-laurent" } });

  // Conversations.
  const everyone = [me, ...team];
  const talk = async ({ people = everyone, unread = 0, ...room }, lines) => {
    const at = (index) => new Date(Date.now() - (lines.length - index) * 7 * 60_000);
    const made = await db.chatConversation.create({ data: { organizationId: org.id, createdById: me.id, lastSeq: lines.length, revision: lines.length, lastMessageAt: at(lines.length - 1), ...room, members: { create: people.map((person) => ({ userId: person.id, role: person === me ? "admin" : "member", lastReadSeq: person === me ? lines.length - unread : lines.length, deliveredSeq: lines.length })) } } });
    for (const [index, [sender, body, reactions = []]] of lines.entries())
      await db.chatMessage.create({ data: { conversationId: made.id, senderId: sender.id, senderName: sender.name, body, clientId: randomUUID(), seq: index + 1, anchorSeq: index + 1, revision: index + 1, createdAt: at(index), reactions: { create: reactions.map(([person, emoji]) => ({ userId: person.id, emoji })) } } });
    return made;
  };
  const channel = (name, extra) => ({ kind: "channel", visibility: "public", name, nameKey: name, ...extra });
  const pair = (person) => ({ kind: "direct", people: [me, person], directKey: [me.id, person.id].sort().join(":") });
  await talk(channel("general", { category: "general", isDefault: true }), [[amara, "Welcome Priya! She starts on the platform team today."], [priya, "Thank you, happy to be here."]]);
  await talk(channel("design", { description: "Work in progress, early and often", unread: 2 }), [[tom, "New booking page is ready to click through."], [priya, "The time zone switch is much clearer now."]]);
  const pilot = await talk(channel("meridian-pilot", { category: "project", description: "Everything for the Meridian pilot", topic: "Go or no-go today" }), [
    [amara, "Sarah confirmed for today. She wants to leave the call with a price and a start date."],
    [priya, "Data residency is settled: everything for Meridian stays in the EU region. I wrote it up for David."],
    [me, "Great, that was the last open question from their security team.", [[amara, "👍"], [tom, "👍"]]],
    [tom, "I shortened the proposal to two pages. The pilot plan is on the first one."],
    [amara, "Reads well. Can we add who on our side answers questions during the first two weeks?"],
    [me, "Yes, put yourself and Priya. I'll bring it to the call.", [[amara, "🎉"]]],
  ]);
  await talk({ ...pair(amara) }, [[amara, "Do you want me to take notes in the Meridian call?"], [me, "Please do, then I can focus on the price."]]);
  await talk({ ...pair(tom), unread: 1 }, [[me, "Can you look at the agenda before noon?"], [tom, "Done, I moved sign-on up."]]);
  console.log(JSON.stringify({ zone, org: org.id, over: over.id, next: next.id, pilot: pilot.id }));
} finally {
  await db.$disconnect();
}
