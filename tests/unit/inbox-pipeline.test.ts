import { promises as fs } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { connectDevAccount } from "@/lib/server/inbox/accounts";
import { runSync } from "@/lib/server/inbox/sync";
import { getConversationDetail, getInboxData } from "@/lib/server/inbox/queries";
import { saveDraft, sendDraft } from "@/lib/server/inbox/operations";
import { upsertFollowUpSuggestions } from "@/lib/server/inbox/followups";

/**
 * Pipeline integration tests (Part 12): the development provider runs the
 * real sync engine, threading, dedupe, isolation, and idempotent sending
 * against a throwaway database. These validate the shared pipeline — not a
 * live Gmail/Outlook connection (blocked on credentials, honestly reported).
 */

let userA: { id: string };
let userB: { id: string };
let accountId = "";
const createdRemoteStores: string[] = [];

beforeAll(async () => {
  userA = await prisma.user.create({
    data: { email: `a-${Date.now()}@test.local`, name: "User A" },
    select: { id: true },
  });
  userB = await prisma.user.create({
    data: { email: `b-${Date.now()}@test.local`, name: "User B" },
    select: { id: true },
  });
});

afterAll(async () => {
  for (const store of createdRemoteStores) {
    await fs.rm(store, { force: true });
  }
  await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id] } } }).catch(() => undefined);
  await prisma.$disconnect();
  const testDb = (globalThis as unknown as { __meetingosTestDb?: string }).__meetingosTestDb;
  if (testDb) await fs.rm(testDb, { force: true });
});

describe("inbox pipeline", () => {
  it("connects the development account and runs an initial sync", async () => {
    const result = await connectDevAccount(userA.id);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    accountId = result.account.id;
    createdRemoteStores.push(`.data/dev-mailbox/${accountId}.json`);
    expect(result.sync.status).toBe("succeeded");
    expect(result.sync.upserted).toBeGreaterThan(10);

    const conversations = await prisma.conversation.count({ where: { userId: userA.id } });
    expect(conversations).toBe(result.sync.upserted);

    // Every conversation carries a triage state row.
    const states = await prisma.inboxState.count({ where: { userId: userA.id } });
    expect(states).toBe(conversations);
  });

  it("re-syncs without duplicating anything (idempotency)", async () => {
    const before = {
      conversations: await prisma.conversation.count({ where: { userId: userA.id } }),
      messages: await prisma.message.count(),
      participants: await prisma.messageParticipant.count(),
    };

    const account = await prisma.connectedAccount.findUniqueOrThrow({ where: { id: accountId } });
    const first = await runSync(account, "incremental");
    const second = await runSync(account, "incremental");

    expect(first.status).toBe("succeeded");
    expect(second.status).toBe("succeeded");
    expect(first.upserted).toBe(0);
    expect(second.upserted).toBe(0);

    const after = {
      conversations: await prisma.conversation.count({ where: { userId: userA.id } }),
      messages: await prisma.message.count(),
      participants: await prisma.messageParticipant.count(),
    };
    expect(after).toEqual(before);
  });

  it("isolates accounts and mailboxes per user", async () => {
    const dataA = await getInboxData(userA.id, { view: "all" });
    const dataB = await getInboxData(userB.id, { view: "all" });
    expect(dataA.list.length).toBeGreaterThan(0);
    expect(dataB.list.length).toBe(0);
    expect(dataB.accounts).toHaveLength(0);

    const aConversation = dataA.list[0]!;
    expect(await getConversationDetail(userA.id, aConversation.id)).not.toBeNull();
    expect(await getConversationDetail(userB.id, aConversation.id)).toBeNull();
  });

  it("serves attachments only to their owner", async () => {
    const attachment = await prisma.attachment.findFirst({
      where: { message: { conversation: { userId: userA.id } } },
    });
    expect(attachment).not.toBeNull();

    // The exact authz shape used by /api/inbox/attachments/[id].
    const forA = await prisma.attachment.findFirst({
      where: { id: attachment!.id, message: { conversation: { userId: userA.id } } },
    });
    const forB = await prisma.attachment.findFirst({
      where: { id: attachment!.id, message: { conversation: { userId: userB.id } } },
    });
    expect(forA).not.toBeNull();
    expect(forB).toBeNull();
  });

  it("never double-sends on retry (idempotent send key)", async () => {
    const conversation = await prisma.conversation.findFirstOrThrow({
      where: { userId: userA.id },
      orderBy: { lastMessageAt: "desc" },
    });
    const messagesBefore = await prisma.message.count({
      where: { conversationId: conversation.id },
    });

    const draft = await saveDraft(userA.id, {
      conversationId: conversation.id,
      composeKind: "reply",
      to: ["counterparty@example.com"],
      subject: "Re: test",
      bodyPlain: "Reply body for the idempotency test.",
    });
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;

    const first = await sendDraft(userA.id, draft.data!.id);
    expect(first.ok).toBe(true);

    const second = await sendDraft(userA.id, draft.data!.id);
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.data?.alreadySent).toBe(true);

    const messagesAfter = await prisma.message.count({
      where: { conversationId: conversation.id },
    });
    expect(messagesAfter).toBe(messagesBefore + 1);
  });

  it("creates follow-up suggestions exactly once (dedupe keys)", async () => {
    // The deck-promise fixture carries an explicit user commitment
    // ("I'll send you the draft deck by Friday").
    const conversation = await prisma.conversation.findFirstOrThrow({
      where: { userId: userA.id, subject: { contains: "Q1 review deck" } },
      include: { messages: { orderBy: { sentAt: "asc" }, include: { participants: true } } },
    });

    const input = {
      conversationId: conversation.id,
      subject: conversation.subject,
      messages: conversation.messages.map((message) => ({
        sentAt: message.sentAt,
        isFromOwner: message.isFromOwner,
        fromName: message.participants.find((participant) => participant.role === "from")?.name ?? "X",
        bodyPlain: message.bodyPlain,
      })),
    };

    await upsertFollowUpSuggestions(userA.id, input);
    const afterFirst = await prisma.followUp.count({
      where: { userId: userA.id, conversationId: conversation.id, origin: "ai-suggested" },
    });
    expect(afterFirst).toBeGreaterThan(0);

    await upsertFollowUpSuggestions(userA.id, input);
    const afterSecond = await prisma.followUp.count({
      where: { userId: userA.id, conversationId: conversation.id, origin: "ai-suggested" },
    });
    expect(afterSecond).toBe(afterFirst);
  });

  it("prioritizes by structure, not by urgent language", async () => {
    // Northwind's questionnaire carries a concrete request + attachment;
    // the LinkedIn auto-mail carries nothing — and no test replied on either.
    const questionnaire = await prisma.conversation.findFirst({
      where: { userId: userA.id, subject: { contains: "Security questionnaire" } },
      include: { prioritySignals: true },
    });
    const newsletter = await prisma.conversation.findFirst({
      where: { userId: userA.id, subject: { contains: "LinkedIn" } },
      include: { prioritySignals: true },
    });

    expect(questionnaire?.prioritySignals.length ?? 0).toBeGreaterThan(0);
    expect(questionnaire?.prioritySignals.some((signal) => ["unanswered-request", "direct-question", "attachment-action"].includes(signal.kind))).toBe(true);
    expect(newsletter?.prioritySignals.length ?? 0).toBe(0);
  });
});
