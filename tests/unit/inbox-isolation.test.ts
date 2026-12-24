import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prisma } from "@/lib/server/db";
import { homeMail } from "@/lib/server/home/mail";
import { getOrCreateSummary, draftReply } from "@/lib/server/inbox/ai/service";
import {
  confirmFollowUp,
  createFollowUp,
  deleteDraft,
  dispatchDueScheduledDrafts,
  saveDraft,
  sendDraft,
  setSnoozed,
  updateFollowUp,
} from "@/lib/server/inbox/operations";
import { getBriefingInput, getConversationDetail, getDraft, getInboxData } from "@/lib/server/inbox/queries";

/** What one user can see or change must never include another user's mail. */

const NEEDLE = "zephyrquartz";
let alice: { id: string };
let bob: { id: string };
let aliceAccount = "";
let bobAccount = "";
let secret = "";
let bobThread = "";

async function mailbox(userId: string, subject: string, body: string) {
  const account = await prisma.connectedAccount.create({
    data: { userId, provider: "dev", externalAccountId: `x-${userId}`, emailAddress: `${userId}@test.local`, displayName: "Test", status: "connected", isDevelopment: true, lastSyncAt: new Date() },
  });
  const conversation = await prisma.conversation.create({
    data: {
      userId, provider: "dev", firstMessageAt: new Date(), connectedAccountId: account.id, externalThreadId: `t-${userId}`, subject, snippet: body.slice(0, 80),
      senderName: "Carol", senderEmail: "carol@example.com", folder: "inbox", lastMessageAt: new Date(), messageCount: 1, sourceVersion: "v1", priorityScore: 80,
      inboxStates: { create: { userId } },
      messages: {
        create: {
          connectedAccountId: account.id, externalMessageId: `m-${userId}`, sentAt: new Date(), bodyPlain: body, snippet: body.slice(0, 80), isFromOwner: false,
          participants: { create: [{ role: "from", name: "Carol", emailAddress: "carol@example.com" }] },
          attachments: { create: [{ filename: `${NEEDLE}-${userId}.pdf`, mimeType: "application/pdf", sizeBytes: 10, isInline: false, storageKey: "" }] },
        },
      },
    },
  });
  return { accountId: account.id, conversationId: conversation.id };
}

beforeAll(async () => {
  [alice, bob] = (await Promise.all(
    ["alice", "bob"].map((name) => prisma.user.create({ data: { email: `${name}-${Date.now()}@test.local`, name }, select: { id: true } })),
  )) as [{ id: string }, { id: string }];
  const [a, b] = await Promise.all([
    mailbox(alice.id, "Confidential merger", `Can you review the ${NEEDLE} plan by Friday?`),
    mailbox(bob.id, "Lunch", "Are you free for lunch tomorrow?"),
  ]);
  aliceAccount = a.accountId;
  secret = a.conversationId;
  bobAccount = b.accountId;
  bobThread = b.conversationId;
});
afterAll(async () => {
  await prisma.user.deleteMany({ where: { id: { in: [alice.id, bob.id] } } });
  await prisma.$disconnect();
});

describe("reading", () => {
  it("finds the owner's message in search, with the matching passage", async () => {
    const data = await getInboxData(alice.id, { view: "all", q: NEEDLE });
    expect(data.list.map((item) => item.id)).toEqual([secret]);
  });

  it("reveals nothing to others through search, counts, accounts or detail", async () => {
    const [search, person, forced, detail] = await Promise.all([
      getInboxData(bob.id, { view: "all", q: NEEDLE }),
      getInboxData(bob.id, { view: "all", q: "from:carol merger" }),
      getInboxData(bob.id, { view: "all", accountId: aliceAccount }),
      getConversationDetail(bob.id, secret),
    ]);
    for (const data of [search, person]) {
      // His own attachment is named after the needle too; hers must not appear.
      expect(data.list.some((item) => item.id === secret)).toBe(false);
      expect(JSON.stringify(data)).not.toContain("Confidential");
      expect(data.counts.all).toBe(1);
      expect(data.accounts.map((account) => account.id)).toEqual([bobAccount]);
    }
    expect(JSON.stringify(forced)).not.toContain("Confidential");
    expect(detail).toBeNull();
  });

  it("keeps related history and briefings within one owner", async () => {
    const [detail, briefing] = await Promise.all([getConversationDetail(bob.id, bobThread), getBriefingInput(bob.id)]);
    expect(JSON.stringify([detail, briefing])).not.toMatch(/Confidential|merger/);
    expect(briefing.unread).toBe(1);
  });

  it("refuses AI on someone else's conversation, even with a cached summary", async () => {
    expect((await getOrCreateSummary(alice.id, secret, "short")).ok).toBe(true);
    expect(await getOrCreateSummary(bob.id, secret, "short")).toMatchObject({ ok: false, code: "not-found" });
    expect((await draftReply(bob.id, { conversationId: secret, mode: "draft", draftText: "" })).ok).toBe(false);
  });
});

describe("drafts", () => {
  const input = (patch: object = {}) => ({ accountId: aliceAccount, composeKind: "to" as const, to: ["x@example.com"], cc: [], bcc: [], subject: "S", bodyPlain: "B", ...patch });

  it("cannot use another user's mailbox or conversation", async () => {
    const mine = { ...input(), accountId: bobAccount };
    expect((await saveDraft(bob.id, input())).ok).toBe(false);
    expect((await saveDraft(bob.id, { ...mine, composeKind: "reply", conversationId: secret })).ok).toBe(false);
  });

  it("cannot be read, changed, sent or deleted by others", async () => {
    const saved = await saveDraft(alice.id, input());
    if (!saved.ok) throw new Error(saved.message);
    const id = saved.data!.id;
    expect(await getDraft(bob.id, id)).toBeNull();
    expect((await saveDraft(bob.id, { ...input({ subject: "Hacked" }), accountId: bobAccount, draftId: id })).ok).toBe(false);
    expect(await sendDraft(bob.id, id)).toMatchObject({ code: "not-found" });
    expect((await deleteDraft(bob.id, id)).ok).toBe(false);
    expect((await getDraft(alice.id, id))?.subject).toBe("S");
  });

  it("rejects bad addresses and past times, and leaves other users' schedules alone", async () => {
    expect((await saveDraft(alice.id, input({ scheduledAt: new Date(Date.now() - 60_000) }))).ok).toBe(false);
    const bad = await saveDraft(alice.id, input({ to: ["nonsense"] }));
    if (bad.ok) expect(await sendDraft(alice.id, bad.data!.id)).toMatchObject({ ok: false, code: "invalid" });
    const later = await saveDraft(alice.id, input({ scheduledAt: new Date(Date.now() + 3_600_000) }));
    if (!later.ok) throw new Error(later.message);
    await prisma.draft.update({ where: { id: later.data!.id }, data: { scheduledAt: new Date(Date.now() - 1000) } });
    expect(await dispatchDueScheduledDrafts(bob.id)).toBe(0);
    expect((await getDraft(alice.id, later.data!.id))?.state).toBe("scheduled");
  });
});

describe("follow-ups", () => {
  it("stay with their owner, and suggestions count only once confirmed", async () => {
    expect((await createFollowUp(bob.id, { title: "Peek", conversationId: secret })).ok).toBe(false);
    const suggestion = await prisma.followUp.create({
      data: { userId: alice.id, conversationId: secret, origin: "ai-suggested", title: "Review the plan", dueAt: new Date(Date.now() + 3_600_000) },
    });
    expect((await confirmFollowUp(bob.id, suggestion.id)).ok).toBe(false);
    expect((await getBriefingInput(alice.id)).dueFollowUps).toEqual([]);
    expect((await confirmFollowUp(alice.id, suggestion.id)).ok).toBe(true);
    expect((await getBriefingInput(alice.id)).dueFollowUps.map((item) => item.id)).toEqual([suggestion.id]);

    // Completing must not erase the date, and keeps the note.
    expect((await updateFollowUp(alice.id, suggestion.id, { status: "done", completionNotes: "Reviewed" })).ok).toBe(true);
    expect(await prisma.followUp.findUniqueOrThrow({ where: { id: suggestion.id } })).toMatchObject({ status: "done", completionNotes: "Reviewed", dueAt: suggestion.dueAt });
  });
});

it("hides snoozed conversations from the inbox until their time", async () => {
  expect((await setSnoozed(bob.id, bobThread, new Date(Date.now() - 1000))).ok).toBe(false);
  await setSnoozed(bob.id, bobThread, new Date(Date.now() + 3_600_000));
  expect((await getInboxData(bob.id, { view: "all" })).list).toEqual([]);
  expect((await getInboxData(bob.id, { view: "snoozed" })).list).toHaveLength(1);
  await setSnoozed(bob.id, bobThread, null);
  expect((await getInboxData(bob.id, { view: "all" })).list).toHaveLength(1);
});

it("shows the same priority mail on Home as in the Inbox", async () => {
  const onHome = async () => (await homeMail(bob.id, new Date())).rows.some((row) => row.id === bobThread && row.unread && row.important);
  const set = (data: object) => prisma.inboxState.updateMany({ where: { userId: bob.id, conversationId: bobThread }, data });

  await set({ isRead: false, snoozedUntil: null, priorityOverride: null });
  expect(await onHome()).toBe(true);
  await set({ priorityOverride: "mute" });
  expect(await onHome()).toBe(false);
  await set({ priorityOverride: null, snoozedUntil: new Date(Date.now() + 3_600_000) });
  expect(await onHome()).toBe(false);
  await set({ snoozedUntil: null });
});
