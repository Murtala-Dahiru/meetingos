/**
 * Seeing a contact gives no right to what is connected to it. Four people:
 * Host runs the meetings, Guest was invited, Stranger only knows the same
 * contact, Colleague shares a workspace with Host.
 */
import { beforeAll, describe, expect, it, vi } from "vitest";

const session = vi.hoisted(() => ({ user: null as null | { id: string; email: string; name: string } }));
vi.mock("@/lib/server/session", () => ({ getSessionUser: async () => session.user, getSessionClaims: async () => (session.user ? { sub: session.user.id } : null) }));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }), headers: async () => new Headers() }));

import { GET as sections } from "@/app/api/people/[id]/sections/route";
import { DELETE, PATCH } from "@/app/api/people/[id]/route";
import { POST as ops } from "@/app/api/people/[id]/ops/route";
import { GET as timelineRoute } from "@/app/api/people/[id]/timeline/route";
import { GET as directory } from "@/app/api/people/route";
import { PATCH as patchFollowUp } from "@/app/api/people/follow-ups/[id]/route";
import { GET as organizationRoute } from "@/app/api/people/organizations/[id]/route";
import { prisma } from "@/lib/server/db";
import { loadSubject, sharedMeetings, type Viewer } from "@/lib/server/people/access";
import { getContactCommitments } from "@/lib/server/people/commitments";
import { getPeopleOverview } from "@/lib/server/people/directory";
import { listContactNotes } from "@/lib/server/people/notes";
import { briefText, getBrief, getContactMeetings, getContinuity, getSharedContext } from "@/lib/server/people/profile";
import { getRelationshipTimeline, type TimelineEvent } from "@/lib/server/people/timeline";
import { at, makePerson } from "./calendar-fixtures";

const MAYA = "maya@client.test";
let host: Viewer;
let guest: Viewer;
let stranger: Viewer;
let colleague: Viewer;
let team = "";
let meetingId = "";
let actionId = "";
const contactOf = new Map<string, string>();

const contactFor = async (user: Viewer) => {
  const contact = await prisma.contact.create({ data: { userId: user.id, name: "Maya Chen", emailAddress: MAYA, source: "manual" }, select: { id: true } });
  contactOf.set(user.id, contact.id);
};
const subject = async (user: Viewer) => (await loadSubject(user.id, contactOf.get(user.id)!))!;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const request = (path: string, method = "GET", body?: unknown) => new Request(`http://localhost${path}`, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
const post = async (contactId: string, body: unknown) => {
  const response = await ops(request("/x", "POST", body), params(contactId));
  return { status: response.status, body: (await response.json()) as { note?: { id: string; updatedAt: string } } };
};

beforeAll(async () => {
  const people = await Promise.all(["Host", "Guest", "Stranger", "Colleague"].map(async (name) => ({ name, ...(await makePerson(name)) })));
  [host, guest, stranger, colleague] = people as unknown as [Viewer, Viewer, Viewer, Viewer];
  team = (
    await prisma.organization.create({
      data: { name: "Team", memberships: { create: [{ userId: host.id, role: "owner" }, { userId: colleague.id, role: "member" }] } },
      select: { id: true },
    })
  ).id;
  await Promise.all([host, guest, stranger, colleague].map(contactFor));

  const start = at(-3, 10);
  const event = await prisma.calendarEvent.create({
    data: {
      orgId: team, ownerUserId: host.id, title: "Renewal review", startUtc: start, endUtc: new Date(start.getTime() + 3_600_000), status: "confirmed", source: "user",
      participants: { create: [{ name: "Maya Chen", emailAddress: MAYA }, { name: "Guest", emailAddress: guest.email }] },
    },
  });
  const record = await prisma.meetingRecord.create({
    data: {
      organizationId: team, userId: host.id, calendarEventId: event.id, title: "Renewal review", status: "completed", scheduledStartUtc: start,
      decisions: { create: [{ title: "Extend to 2028", status: "approved", decidedAt: at(-3, 11) }, { title: "Cut the price", status: "proposed" }] },
      actions: {
        create: [
          { title: "Send the contract", ownerId: host.id, ownerName: "Host", status: "assigned", dueAt: at(-1, 12) },
          { title: "Check with legal", ownerName: "Maya Chen", status: "assigned" },
          { title: "Book the room", ownerName: "Maya", status: "assigned" },
          { title: "Invented by AI", ownerName: "Maya Chen", status: "proposed", source: "assistant" },
        ],
      },
      documents: { create: [{ kind: "link", name: "Agenda.pdf", url: "https://x.test" }, { kind: "link", name: "Margins.xlsx", url: "https://x.test", accessLevel: "hosts" }] },
      noteDocs: {
        create: [
          { visibility: "shared", blocks: { create: [{ text: "Shared sentence" }, { text: "Removed sentence", deletedAt: new Date() }] } },
          { visibility: "private", ownerId: host.id, blocks: { create: { text: "Host only sentence" } } },
        ],
      },
    },
    include: { actions: true },
  });
  meetingId = record.id;
  actionId = record.actions.find((item) => item.title === "Send the contract")!.id;
});

describe("meetings around a contact", () => {
  it("show each person only what they may open", async () => {
    const seen = async (user: Viewer) => (await sharedMeetings(user, [MAYA])).map((item) => [item.title, item.isHost]);
    expect(await seen(host)).toEqual([["Renewal review", true]]);
    expect(await seen(guest)).toEqual([["Renewal review", false]]);
    expect(await seen(stranger)).toEqual([]);
    expect(await seen(colleague)).toEqual([]);
  });

  it("keep hosts-only files, private notes and deleted text out", async () => {
    const read = async (user: Viewer) => JSON.stringify(await getSharedContext(user, [MAYA]));
    const forHost = await read(host);
    expect(forHost).toContain("Margins.xlsx");
    const forGuest = await read(guest);
    expect(forGuest).toContain("Agenda.pdf");
    expect(forGuest).toContain("Shared sentence");
    for (const hidden of ["Margins", "Removed sentence", "Host only"]) expect(forGuest).not.toContain(hidden);
    expect(await read(stranger)).toBe('{"decisions":[],"documents":[],"notes":[]}');
  });

  it("decide ownership by account or attendee, never by a first name or an unaccepted suggestion", async () => {
    const commitments = await getContactCommitments(host, await subject(host));
    expect(commitments.mine.map((item) => [item.title, item.overdue])).toEqual([["Send the contract", true]]);
    expect(commitments.theirs.map((item) => item.title)).toEqual(["Check with legal"]);
    const forGuest = await getContactCommitments(guest, await subject(guest));
    expect(forGuest.mine).toEqual([]);
    expect(forGuest.theirs[0]).toMatchObject({ title: "Check with legal", canUpdate: false });
  });

  it("separate what was agreed from what was only proposed", async () => {
    const brief = await getBrief(host, await subject(host));
    expect(brief.confirmed.map((item) => item.title)).toEqual(["Extend to 2028"]);
    expect(brief.unconfirmed.map((item) => item.title)).toEqual(["Cut the price"]);
    const text = briefText("Maya Chen", brief);
    expect(text.find((item) => item.excerpt.includes("Cut the price"))!.title).toContain("NOT CONFIRMED");
    expect(JSON.stringify(briefText("Maya Chen", await getBrief(stranger, await subject(stranger))))).toBe("[]");
  });

  it("disappear when access ends", async () => {
    const other = { name: "Leaver", ...(await makePerson("Leaver")) };
    await contactFor(other);
    await prisma.meetingInvitation.create({ data: { meetingRecordId: meetingId, email: other.email, invitedByUserId: host.id } });
    expect((await getContactMeetings(other, [MAYA])).past).toHaveLength(1);
    await prisma.meetingInvitation.updateMany({ where: { email: other.email }, data: { status: "revoked" } });
    expect((await getContactMeetings(other, [MAYA])).past).toHaveLength(0);
    // What is left is one's own: the day the person was added.
    expect((await getRelationshipTimeline(other, await subject(other))).events.map((item) => item.key)).toEqual(["milestone:added"]);
  });
});

describe("the timeline", () => {
  it("pages through items of the same instant without loss or repetition", async () => {
    const user = { name: "Tim", ...(await makePerson("Tim")) };
    await contactFor(user);
    const contactId = contactOf.get(user.id)!;
    const same = at(-2, 9);
    await prisma.contactNote.createMany({ data: Array.from({ length: 7 }, (_, i) => ({ contactId, authorId: user.id, body: `Note ${i}`, createdAt: same })) });
    await prisma.followUp.createMany({ data: Array.from({ length: 6 }, (_, i) => ({ userId: user.id, contactId, origin: "user", title: `Task ${i}`, createdAt: i < 3 ? same : at(-4, i) })) });
    const all: TimelineEvent[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 6; i++) {
      const page = await getRelationshipTimeline(user, await subject(user), { limit: 4, cursor });
      all.push(...page.events);
      cursor = page.nextCursor;
      if (!cursor) break;
    }
    // Seven notes, six follow-ups and the day the person was added.
    expect([all.length, new Set(all.map((item) => item.key)).size]).toEqual([14, 14]);
    expect(all.map((item) => item.at)).toEqual([...all.map((item) => item.at)].sort().reverse());
    const ranged = await getRelationshipTimeline(user, await subject(user), { from: at(-5, 0), to: at(-3, 0), types: ["follow-up"] });
    expect(ranged.events.map((item) => item.title).sort()).toEqual(["Task 3", "Task 4", "Task 5"]);
  });

  it("shows one entry per meeting, every date of a repeating one, and links to each", async () => {
    const start = at(-15, 8);
    await prisma.calendarEvent.create({
      data: {
        orgId: team, ownerUserId: host.id, title: "Weekly", startUtc: start, endUtc: new Date(start.getTime() + 1_800_000), status: "confirmed", source: "user", recurrenceFreq: "weekly", recurrenceCount: 4,
        participants: { create: [{ name: "Maya Chen", emailAddress: MAYA }] },
      },
    });
    const { events } = await getRelationshipTimeline(host, await subject(host));
    const count = (title: string) => events.filter((item) => item.type === "meeting" && item.title === title).length;
    expect([count("Renewal review"), count("Weekly")]).toEqual([1, 3]);
    expect(events.find((item) => item.title === "Extend to 2028")).toMatchObject({ type: "decision", source: "Renewal review", href: `/meetings/${meetingId}?tab=decisions` });
    const continuity = await getContinuity(host, await subject(host));
    expect(continuity.nextMeeting?.title).toBe("Weekly");
    expect(continuity.lastInteraction?.title).toBe("Weekly");
    expect(continuity.suggestions.map((item) => item.key)).toContain("mine");
  });
});

describe("notes", () => {
  it("stay private until shared, and only colleagues who know the person can read them", async () => {
    session.user = host;
    const id = contactOf.get(host.id)!;
    const created = await post(id, { op: "save-note", noteId: null, body: "<p>Renewal is <b>fragile</b></p><script>x</script>" });
    const note = created.body.note!;
    const read = async (user: Viewer) => (await listContactNotes(user, contactOf.get(user.id)!, [MAYA])).notes;
    expect((await read(host)).map((item) => item.body)).toEqual(["<p>Renewal is <strong>fragile</strong></p>"]);
    expect(await read(colleague)).toEqual([]);

    expect((await post(id, { op: "note-visibility", noteId: note.id, organizationId: team })).status).toBe(200);
    expect(await read(colleague)).toMatchObject([{ mine: false, authorName: "Host", sharedWith: { name: "Team" }, versionCount: 0 }]);
    expect(await read(stranger)).toEqual([]);
    expect((await listContactNotes(colleague, contactOf.get(colleague.id)!, ["somebody@else.test"])).notes).toEqual([]);

    // Reading is not editing, for the colleague's own contact or the author's.
    session.user = colleague;
    const theirs = contactOf.get(colleague.id)!;
    for (const op of [{ op: "save-note", noteId: note.id, body: "<p>Mine now</p>" }, { op: "delete-note", noteId: note.id }, { op: "note-visibility", noteId: note.id, organizationId: null }]) {
      expect((await post(theirs, op)).status).toBe(404);
      expect((await post(id, op)).status).toBe(404);
    }
    session.user = stranger;
    const own = await post(contactOf.get(stranger.id)!, { op: "save-note", noteId: null, body: "<p>x</p>" });
    expect((await post(contactOf.get(stranger.id)!, { op: "note-visibility", noteId: own.body.note!.id, organizationId: team })).status).toBe(403);

    // It is not in what the assistant gets, and ends with the author's membership.
    expect(JSON.stringify(briefText("Maya", await getBrief(host, await subject(host))))).not.toContain("fragile");
    await prisma.membership.deleteMany({ where: { userId: host.id, organizationId: team } });
    expect(await read(colleague)).toEqual([]);
    await prisma.membership.create({ data: { userId: host.id, organizationId: team, role: "owner" } });
  });

  it("refuse a save over newer text and keep the earlier version for the author", async () => {
    session.user = guest;
    const id = contactOf.get(guest.id)!;
    const first = (await post(id, { op: "save-note", noteId: null, body: "<p>One</p>" })).body.note!;
    const second = await post(id, { op: "save-note", noteId: first.id, body: "<p>Two</p>", baseUpdatedAt: first.updatedAt });
    expect(second.status).toBe(200);
    expect((await post(id, { op: "save-note", noteId: first.id, body: "<p>Late</p>", baseUpdatedAt: first.updatedAt })).status).toBe(409);
    const versions = async (contactId: string) => ((await (await sections(request(`/x?section=note-versions&note=${first.id}`), params(contactId))).json()) as { data?: { body: string }[] }).data;
    expect((await versions(id))!.map((item) => item.body)).toEqual(["<p>One</p>"]);
    session.user = host;
    expect(await versions(contactOf.get(host.id)!)).toEqual([]);
  });
});

describe("the API", () => {
  it("refuses signed-out requests and other people's ids everywhere", async () => {
    const victim = contactOf.get(host.id)!;
    const followUp = await prisma.followUp.create({ data: { userId: host.id, contactId: victim, origin: "user", title: "Private task" } });
    const organization = await prisma.contactOrganization.create({ data: { userId: host.id, name: "Private org", nameKey: "private org" } });
    const calls = (): [string, Promise<Response>][] => [
      ...["continuity", "meetings", "conversations", "commitments", "context", "prepare", "note-versions", "thread"].map((name) => [name, sections(request(`/x?section=${name}`), params(victim))] as [string, Promise<Response>]),
      ["timeline", timelineRoute(request("/x"), params(victim))],
      ["patch", PATCH(request("/x", "PATCH", { name: "Taken" }), params(victim))],
      ["op", ops(request("/x", "POST", { op: "star", value: true }), params(victim))],
      ["follow-up", patchFollowUp(request("/x", "PATCH", { status: "done" }), params(followUp.id))],
      ["organization", organizationRoute(request("/x"), params(organization.id))],
      ["delete", DELETE(request("/x", "DELETE"), params(victim))],
    ];
    const statuses = async () => Promise.all(calls().map(async ([name, response]) => [name, (await response).status]));
    session.user = null;
    expect((await statuses()).filter(([, status]) => status !== 401)).toEqual([]);
    session.user = stranger;
    expect((await statuses()).filter(([, status]) => status !== 404)).toEqual([]);
    expect(await prisma.contact.findUnique({ where: { id: victim } })).toMatchObject({ name: "Maya Chen", isStarred: false });
    expect(await (await directory(request("/x?q=maya"))).json()).toMatchObject({ total: 1, contacts: [{ id: contactOf.get(stranger.id) }] });
    expect((await getPeopleOverview(stranger)).activity).toEqual([]);
    expect((await getPeopleOverview(host)).activity.map((item) => item.title)).toContain("Extend to 2028");
  });

  it("lets the meeting decide who completes its actions", async () => {
    const done = { op: "action-status", meetingId, actionId, done: true };
    session.user = stranger;
    expect((await post(contactOf.get(stranger.id)!, done)).status).toBe(403);
    session.user = guest;
    expect((await post(contactOf.get(guest.id)!, done)).status).toBe(403);
    expect(await prisma.meetingAction.findUnique({ where: { id: actionId } })).toMatchObject({ status: "assigned" });
    session.user = host;
    expect((await post(contactOf.get(host.id)!, done)).status).toBe(200);
    expect(await prisma.meetingAction.findUnique({ where: { id: actionId } })).toMatchObject({ status: "completed", completedById: host.id });
  });
});
