import { randomUUID } from "node:crypto";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { drainIndexJobs, enqueueIndexJob } from "@/lib/server/ai/memory/indexer";
import { ensureMemoryFresh } from "@/lib/server/ai/rag";
import { canMailFor, sendCalendarMail } from "@/lib/server/calendar/mail";
import { prisma } from "@/lib/server/db";
import { isInvited } from "@/lib/server/meetings/authorization";
import { setPartStore } from "@/lib/server/meetings/files";
import { myMeetingsWhere } from "@/lib/server/meetings/hub";
import { sameName } from "@/lib/server/same-name";
import { visibleMeetingsWhere } from "@/lib/server/people/access";
import { mailOrganizationInvitation } from "@/lib/server/orgs/invitation-mail";
import { createInvitation, deleteOrganization } from "@/lib/server/orgs/service";
import { memoryStorage, must, organization, person, world } from "./communicate-fixtures";

/** Faults found while preparing the public launch, each kept from coming back. */

let w: Awaited<ReturnType<typeof world>>;
beforeAll(async () => void (w = await world()));

interface Sent { key: string; body: { to: string[]; from: string; reply_to?: string; subject: string; text: string } }
const sent: Sent[] = [];
let status = 200;
const withMailService = () => {
  vi.stubEnv("MAIL_API_KEY", "test-key");
  vi.stubEnv("MAIL_FROM", "hello@meetingos.test");
};
beforeEach(() => {
  sent.length = 0;
  status = 200;
  vi.stubGlobal("fetch", async (url: string, init: { headers: Record<string, string>; body: string }) => {
    if (!String(url).startsWith("https://api.resend.com/")) return new Response("{}");
    sent.push({ key: init.headers["Idempotency-Key"]!, body: JSON.parse(init.body) });
    return new Response("{}", { status });
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("mail without a connected mailbox", () => {
  const invite = async () => must(await createInvitation(w.olga.id, w.acme.id, `new-${randomUUID().slice(0, 8)}@example.test`, "member"));
  const mail = async () => {
    const { invitation, token } = await invite();
    return { invitation, result: await mailOrganizationInvitation(w.olga, w.acme.id, invitation, `https://app.test/invite/${token}`), token };
  };

  it("sends an organization invitation to the invited address only", async () => {
    withMailService();
    const { invitation, result, token } = await mail();
    expect(result).toBe("sent");
    expect(sent).toHaveLength(1);
    expect(sent[0]!.body).toMatchObject({ to: [invitation.email], reply_to: w.olga.email });
    expect(sent[0]!.body.text).toContain(token);
  });
  it("says when the provider refused, and when there is no mail service", async () => {
    withMailService();
    status = 500;
    expect((await mail()).result).toBe("failed");
    vi.unstubAllEnvs();
    vi.stubEnv("MAIL_API_KEY", "");
    sent.length = 0;
    expect((await mail()).result).toBe("manual");
    expect(sent).toHaveLength(0);
  });
  it("sends calendar mail through the service", async () => {
    vi.stubEnv("MAIL_API_KEY", "");
    const message = { to: "guest@example.test", subject: "Invitation", lines: ["Hello"] };
    expect(await canMailFor(w.ben.id)).toBe(false);
    expect(await sendCalendarMail(w.ben.id, message)).toBe("no-account");
    withMailService();
    expect(await canMailFor(w.ben.id)).toBe(true);
    expect(await sendCalendarMail(w.ben.id, message)).toBe("sent");
    expect(sent[0]!.body).toMatchObject({ to: ["guest@example.test"], reply_to: w.ben.email });
  });
});

describe("deleting an organization", () => {
  it("removes its files from storage and nobody else's", async () => {
    const chat = memoryStorage();
    const removed: string[] = [];
    setPartStore({ put: async () => {}, read: async () => new ReadableStream(), remove: async (keys) => void removed.push(...keys) });
    const [mine, other] = await Promise.all([organization("Gone"), organization("Stays")]);
    const owner = await person("Owner", mine.id, "owner");
    for (const org of [mine, other]) {
      const conversation = await prisma.chatConversation.create({ data: { organizationId: org.id, kind: "group", name: "Files" } });
      const storageKey = `${org.id}/plan.pdf`;
      chat.put(`memory://${storageKey}`, new Uint8Array([1]), "application/pdf");
      await prisma.chatFile.create({ data: { conversationId: conversation.id, uploaderId: owner.id, fileName: "plan.pdf", extension: "pdf", mimeType: "application/pdf", sizeBytes: 1, storageKey, status: "ready" } });
    }
    const files = { recording: `${randomUUID()}-10-10.webm`, document: `${randomUUID()}-10-10.pdf`, kept: `${randomUUID()}-10-10.webm` };
    const recorded = async (org: { id: string }, storagePath: string) => {
      const record = await prisma.meetingRecord.create({ data: { organizationId: org.id, userId: owner.id, title: "Recorded", status: "ended" } });
      const room = await prisma.meetingRoom.create({ data: { meetingRecordId: record.id, providerRoomId: `room-${record.id}` } });
      await prisma.meetingRecording.create({ data: { meetingRoomId: room.id, requestedByUserId: owner.id, status: "ready", storagePath } });
      return record;
    };
    const record = await recorded(mine, files.recording);
    await recorded(other, files.kept);
    await prisma.meetingDocument.create({ data: { meetingRecordId: record.id, kind: "upload", name: "plan.pdf", storageKey: files.document } });
    expect((await deleteOrganization(owner.id, mine.id, mine.name)).ok).toBe(true);
    expect([...chat.files.keys()]).toEqual([`${other.id}/plan.pdf`]);
    expect(removed.sort()).toEqual([`meeting-documents/${files.document}/1`, `recordings/${files.recording}/1`].sort());
    setPartStore(null);
  });
});

describe("the assistant's memory", () => {
  const meeting = (title: string) => prisma.meetingRecord.create({ data: { organizationId: w.acme.id, userId: w.cara.id, title, status: "scheduled" } });
  const knows = async (title: string) => (await prisma.aiMemoryDoc.count({ where: { ownerId: w.cara.id, title: { contains: title } } })) > 0;

  it("learns of what was added after the first question", async () => {
    await meeting("Falcon kickoff");
    await ensureMemoryFresh(w.cara.id);
    expect(await knows("Falcon kickoff")).toBe(true);
    await meeting("Osprey review");
    await ensureMemoryFresh(w.cara.id);
    expect(await knows("Osprey review")).toBe(false); // looked a moment ago
    await prisma.aiMemoryDoc.updateMany({ where: { ownerId: w.cara.id }, data: { indexedAt: new Date(Date.now() - 11 * 60_000) } });
    await ensureMemoryFresh(w.cara.id);
    expect(await knows("Osprey review")).toBe(true);
  });

  it("goes on after a server stopped in the middle of a run", async () => {
    await prisma.aiIndexJob.deleteMany({ where: { ownerId: w.cara.id } });
    const stuck = await prisma.aiIndexJob.create({ data: { ownerId: w.cara.id, kind: "full", status: "running" } });
    await enqueueIndexJob(w.cara.id, "full");
    expect(await prisma.aiIndexJob.count({ where: { ownerId: w.cara.id } })).toBe(1); // still believed to be at work
    await prisma.$executeRaw`UPDATE "AiIndexJob" SET "updatedAt" = now() - interval '11 minutes' WHERE id = ${stuck.id}`;
    expect(await drainIndexJobs(5, w.cara.id)).toEqual({ processed: 1, failed: 0 });
    expect((await prisma.aiIndexJob.findUniqueOrThrow({ where: { id: stuck.id } })).status).toBe("done");
  });

  it("does a job once when two servers take it together", async () => {
    await prisma.aiIndexJob.create({ data: { ownerId: w.cara.id, kind: "full" } });
    const runs = await Promise.all([drainIndexJobs(1, w.cara.id), drainIndexJobs(1, w.cara.id)]);
    expect(runs.reduce((sum, run) => sum + run.processed, 0)).toBe(1);
  });

  it("keeps out what the person excluded", async () => {
    await prisma.aiMemoryDoc.updateMany({ where: { ownerId: w.cara.id, title: { contains: "Falcon" } }, data: { status: "excluded" } });
    await meeting("Heron plan");
    await enqueueIndexJob(w.cara.id, "full");
    await drainIndexJobs(1, w.cara.id);
    expect(await prisma.aiMemoryDoc.count({ where: { ownerId: w.cara.id, title: { contains: "Falcon" }, status: "excluded" } })).toBeGreaterThan(0);
  });
});

describe("addresses with characters that are wildcards in the database", () => {
  it("don't open meetings somebody else was invited to", async () => {
    // Everybody here proved their address, so only the comparison decides.
    await prisma.user.createMany({ data: ["john.smith@example.test", "john_smith@example.test", "%@example.test", "%"].map((email) => ({ email, name: "John", emailVerifiedAt: new Date() })) });
    const event = await prisma.calendarEvent.create({ data: { orgId: w.acme.id, ownerUserId: w.olga.id, title: "Board", startUtc: new Date(), endUtc: new Date(Date.now() + 3_600_000), participants: { create: { emailAddress: "john.smith@example.test", name: "John" } } } });
    const planned = await prisma.meetingRecord.create({ data: { organizationId: w.acme.id, userId: w.olga.id, title: "Board", calendarEventId: event.id } });
    const invited = await prisma.meetingRecord.create({ data: { organizationId: w.acme.id, userId: w.olga.id, title: "Pay", invitations: { create: { email: "john.smith@example.test", invitedByUserId: w.olga.id } } } });
    const sees = async (email: string) => {
      const viewer = { id: w.gina.id, email };
      const only = { id: { in: [planned.id, invited.id] } };
      return [
        await isInvited(planned.id, email),
        await isInvited(invited.id, email),
        await prisma.meetingRecord.count({ where: { AND: [only, await visibleMeetingsWhere(viewer)] } }),
        await prisma.meetingRecord.count({ where: { AND: [only, await myMeetingsWhere(viewer.id, email, w.rival.id)] } }),
      ];
    };
    for (const stranger of ["john_smith@example.test", "%@example.test", "%"]) expect(await sees(stranger)).toEqual([false, false, 0, 0]);
    // The invited person still gets in, however they write their address.
    expect(await sees("John.Smith@example.test")).toEqual([true, true, 2, 2]);
  });

  it("don't make a name everybody's name", async () => {
    const mark = randomUUID().slice(0, 8);
    await prisma.user.createMany({ data: ["Ann", "ann", "Bob"].map((name, n) => ({ name: `${name} ${mark}`, email: `${mark}-${n}@example.test` })) });
    const count = (name: string) => prisma.user.count({ where: { name: sameName(name), email: { startsWith: mark } } });
    expect([await count(`ANN ${mark}`), await count(`%${mark}`), await count(`___ ${mark}`)]).toEqual([2, 0, 0]);
  });
});
