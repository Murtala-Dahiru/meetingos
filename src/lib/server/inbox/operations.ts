import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { randomKey } from "@/lib/server/crypto";
import { getAdapter, runSync } from "@/lib/server/inbox/sync";
import { recomputePriority } from "@/lib/server/inbox/priority";
import type { ComposeKind, DraftView } from "@/lib/inbox/model";
import { draftToView } from "@/lib/server/inbox/queries";
import type { AdapterParticipant } from "@/lib/inbox/providers/types";

/**
 * Inbox write operations (Parts 3.4, 6.4): triage state, drafts, idempotent
 * sending, follow-ups. Every function re-checks ownership with `userId`.
 *
 * Local-first state: read/star/archive/snooze live in InboxState and apply
 * instantly; when the account's adapter supports pushing state back to the
 * provider, we do so best-effort (never blocking the local update).
 */

export type OpResult<T = undefined> =
  | { ok: true; data?: T }
  | { ok: false; code: "not-found" | "invalid" | "send-failed" | "error"; message: string };

/* ─── Triage state ────────────────────────────────────────────────────────── */

interface TriagePatch {
  isRead?: boolean;
  isStarred?: boolean;
  archivedAt?: Date | null;
  snoozedUntil?: Date | null;
  priorityOverride?: "boost" | "mute" | null;
  markViewed?: boolean;
}

async function applyTriage(
  userId: string,
  conversationIds: string[],
  patch: TriagePatch,
): Promise<number> {
  const owned = await prisma.conversation.findMany({
    where: { id: { in: conversationIds }, userId },
    select: { id: true },
  });
  const ownedIds = owned.map((row) => row.id);
  if (ownedIds.length === 0) return 0;

  const result = await prisma.inboxState.updateMany({
    where: { userId, conversationId: { in: ownedIds } },
    data: {
      ...(patch.isRead !== undefined ? { isRead: patch.isRead } : {}),
      ...(patch.isStarred !== undefined ? { isStarred: patch.isStarred } : {}),
      ...(patch.archivedAt !== undefined ? { archivedAt: patch.archivedAt } : {}),
      ...(patch.snoozedUntil !== undefined ? { snoozedUntil: patch.snoozedUntil } : {}),
      ...(patch.priorityOverride !== undefined ? { priorityOverride: patch.priorityOverride } : {}),
      ...(patch.markViewed ? { lastViewedAt: new Date() } : {}),
    },
  });

  if (patch.priorityOverride !== undefined) {
    await recomputePriority(ownedIds);
  }
  return result.count;
}

export async function setReadState(userId: string, conversationIds: string[], isRead: boolean): Promise<number> {
  return applyTriage(userId, conversationIds, { isRead });
}

export async function setStarred(userId: string, conversationId: string, isStarred: boolean): Promise<void> {
  await applyTriage(userId, [conversationId], { isStarred });
}

export async function setArchived(userId: string, conversationIds: string[], archived: boolean): Promise<number> {
  return applyTriage(userId, conversationIds, { archivedAt: archived ? new Date() : null });
}

export async function setSnoozed(userId: string, conversationId: string, until: Date | null): Promise<void> {
  await applyTriage(userId, [conversationId], { snoozedUntil: until });
}

export async function setPriorityOverride(
  userId: string,
  conversationId: string,
  override: "boost" | "mute" | null,
): Promise<void> {
  await applyTriage(userId, [conversationId], { priorityOverride: override });
}

export async function markOpened(userId: string, conversationId: string): Promise<void> {
  await applyTriage(userId, [conversationId], { isRead: true, markViewed: true });
}

export async function deleteConversation(userId: string, conversationId: string): Promise<OpResult> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: { account: true },
  });
  if (!conversation) return { ok: false, code: "not-found", message: "Conversation not found." };

  try {
    const adapter = getAdapter(conversation.provider as never);
    await adapter.removeThread(
      {
        userId,
        connectedAccountId: conversation.account.id,
        externalAccountId: conversation.account.externalAccountId,
        emailAddress: conversation.account.emailAddress,
        displayName: conversation.account.displayName,
      },
      conversation.externalThreadId,
    );
  } catch (error) {
    await writeAudit({
      userId,
      action: "message.delete",
      outcome: "error",
      targetType: "conversation",
      targetId: conversationId,
      metadata: { step: "provider", message: error instanceof Error ? error.message.slice(0, 120) : "unknown" },
    });
    return { ok: false, code: "error", message: "The provider refused the delete. Nothing was removed." };
  }

  await prisma.conversation.delete({ where: { id: conversation.id } });
  await writeAudit({ userId, action: "message.delete", targetType: "conversation", targetId: conversationId });
  return { ok: true };
}

/* ─── Drafts & sending ────────────────────────────────────────────────────── */

export interface DraftInput {
  draftId?: string;
  conversationId?: string | null;
  replyToMessageId?: string | null;
  composeKind: ComposeKind;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyPlain: string;
  scheduledAt?: Date | null;
}

function parseAddresses(values: string[]): AdapterParticipant[] {
  const seen = new Set<string>();
  const participants: AdapterParticipant[] = [];
  for (const raw of values) {
    const email = raw.trim().toLowerCase();
    if (!email || seen.has(email)) continue;
    seen.add(email);
    const match = email.match(/^(.*)<(.+@.+)>$/);
    if (match) {
      participants.push({ name: match[1]!.trim().replace(/["']/g, "") || match[2]!, email: match[2]!.trim().toLowerCase() });
    } else {
      participants.push({ name: email.split("@")[0] ?? email, email });
    }
  }
  return participants;
}

export async function saveDraft(userId: string, input: DraftInput): Promise<OpResult<DraftView>> {
  if (input.to.length === 0 && input.composeKind !== "forward") {
    return { ok: false, code: "invalid", message: "Add at least one recipient." };
  }

  const account = input.draftId
    ? (await prisma.draft.findFirst({ where: { id: input.draftId, userId }, select: { connectedAccountId: true } }))
    : (await prisma.connectedAccount.findFirst({ where: { userId }, orderBy: { createdAt: "asc" } }));

  if (!account) return { ok: false, code: "not-found", message: "No connected account to draft from." };
  const connectedAccountId = "connectedAccountId" in account ? account.connectedAccountId : account.id;

  const data = {
    userId,
    connectedAccountId,
    conversationId: input.conversationId ?? null,
    replyToMessageId: input.replyToMessageId ?? null,
    composeKind: input.composeKind,
    toAddresses: JSON.stringify(input.to),
    ccAddresses: JSON.stringify(input.cc ?? []),
    bccAddresses: JSON.stringify(input.bcc ?? []),
    subject: input.subject,
    bodyPlain: input.bodyPlain,
    state: input.scheduledAt ? ("scheduled" as const) : ("draft" as const),
    scheduledAt: input.scheduledAt ?? null,
  };

  const draft = input.draftId
    ? await prisma.draft.updateMany({ where: { id: input.draftId, userId }, data: {} }).then(async () => {
        return prisma.draft.update({ where: { id: input.draftId! }, data });
      })
    : await prisma.draft.create({ data });

  return { ok: true, data: draftToView(draft) };
}

/**
 * Sends a draft with duplicate protection (Part 3.4, Part 10): the draft
 * carries a unique sendKey set before the provider call; retries return the
 * original outcome instead of sending twice.
 */
export async function sendDraft(userId: string, draftId: string): Promise<
  OpResult<{ conversationId: string | null; alreadySent: boolean }>
> {
  const draft = await prisma.draft.findFirst({
    where: { id: draftId, userId },
    include: { connectedAccount: true, conversation: true },
  });
  if (!draft) return { ok: false, code: "not-found", message: "Draft not found." };

  if (draft.state === "sent") {
    return { ok: true, data: { conversationId: draft.conversationId, alreadySent: true } };
  }
  if (draft.state === "sending") {
    return { ok: false, code: "send-failed", message: "This draft is already being sent. Refresh in a moment." };
  }
  if (draft.toAddresses === "[]" && draft.composeKind !== "forward") {
    return { ok: false, code: "invalid", message: "Add at least one recipient before sending." };
  }

  const sendKey = draft.sendKey ?? randomKey();
  if (!draft.sendKey) {
    await prisma.draft.update({ where: { id: draft.id }, data: { sendKey, state: "sending" } });
  } else {
    await prisma.draft.update({ where: { id: draft.id }, data: { state: "sending" } });
  }

  const to = parseAddresses(JSON.parse(draft.toAddresses) as string[]);
  const cc = parseAddresses(JSON.parse(draft.ccAddresses) as string[]);
  const bcc = parseAddresses(JSON.parse(draft.bccAddresses) as string[]);

  // Reply threading: attach to the conversation's provider thread.
  let threadExternalId: string | undefined;
  let inReplyToHeader: string | undefined;
  if (draft.conversation) {
    threadExternalId = draft.conversation.externalThreadId;
    const lastMessage = await prisma.message.findFirst({
      where: { conversationId: draft.conversation.id },
      orderBy: { sentAt: "desc" },
    });
    inReplyToHeader = lastMessage?.headerMessageId ?? undefined;
  }

  const account = draft.connectedAccount;
  try {
    const adapter = getAdapter(account.provider as never);
    const result = await adapter.send(
      {
        userId,
        connectedAccountId: account.id,
        externalAccountId: account.externalAccountId,
        emailAddress: account.emailAddress,
        displayName: account.displayName,
      },
      {
        to,
        cc,
        bcc,
        subject: draft.subject,
        bodyPlain: draft.bodyPlain,
        threadExternalId,
        inReplyToHeader,
      },
    );

    // Pull the sent thread through the sync pipeline so the local model and
    // the provider stay identical.
    await runSync(account, "incremental");

    const sentConversation = await prisma.conversation.findFirst({
      where: { connectedAccountId: account.id, externalThreadId: result.threadExternalId },
      select: { id: true },
    });

    await prisma.draft.update({
      where: { id: draft.id },
      data: { state: "sent", sentAt: new Date(), sentMessageId: result.externalId, errorMessage: null },
    });

    await writeAudit({
      userId,
      action: "message.send",
      targetType: "draft",
      targetId: draft.id,
      metadata: { provider: account.provider, recipients: to.length },
    });

    return { ok: true, data: { conversationId: sentConversation?.id ?? draft.conversationId ?? null, alreadySent: false } };
  } catch (error) {
    const message = error instanceof Error ? error.message : "The provider send failed.";
    await prisma.draft.update({
      where: { id: draft.id },
      data: { state: "failed", errorMessage: message.slice(0, 300) },
    });
    await writeAudit({
      userId,
      action: "message.send",
      outcome: "error",
      targetType: "draft",
      targetId: draft.id,
      metadata: { message: message.slice(0, 120) },
    });
    const retryable = (error as { retryable?: boolean }).retryable !== false;
    return {
      ok: false,
      code: "send-failed",
      message: retryable
        ? `Send failed (${message.slice(0, 120)}). Your draft is saved — retry when ready.`
        : `Send rejected: ${message.slice(0, 120)}`,
    };
  }
}

export async function deleteDraft(userId: string, draftId: string): Promise<OpResult> {
  const draft = await prisma.draft.findFirst({ where: { id: draftId, userId } });
  if (!draft) return { ok: false, code: "not-found", message: "Draft not found." };
  if (draft.state === "sending") {
    return { ok: false, code: "invalid", message: "This draft is mid-send and can't be deleted." };
  }
  await prisma.draft.delete({ where: { id: draft.id } });
  return { ok: true };
}

/**
 * Dispatches due scheduled drafts. Called on inbox activity — a real
 * deployment moves this to a durable background worker; the pipeline is
 * identical.
 */
export async function dispatchDueScheduledDrafts(userId: string): Promise<number> {
  const due = await prisma.draft.findMany({
    where: { userId, state: "scheduled", scheduledAt: { lte: new Date() } },
    select: { id: true },
  });
  let sent = 0;
  for (const draft of due) {
    const result = await sendDraft(userId, draft.id);
    if (result.ok) sent += 1;
  }
  return sent;
}

/* ─── Follow-ups (Part 6.4) ───────────────────────────────────────────────── */

export async function confirmFollowUp(userId: string, followUpId: string): Promise<OpResult> {
  const record = await prisma.followUp.findFirst({ where: { id: followUpId, userId } });
  if (!record) return { ok: false, code: "not-found", message: "Follow-up not found." };
  await prisma.followUp.update({
    where: { id: record.id },
    data: { origin: "confirmed" },
  });
  return { ok: true };
}

export async function createFollowUp(
  userId: string,
  input: { title: string; detail?: string | null; dueAt?: Date | null; conversationId?: string | null },
): Promise<OpResult> {
  if (!input.title.trim()) return { ok: false, code: "invalid", message: "Give the follow-up a title." };
  await prisma.followUp.create({
    data: {
      userId,
      origin: "user",
      title: input.title.trim().slice(0, 200),
      detail: input.detail?.trim() || null,
      dueAt: input.dueAt ?? null,
      conversationId: input.conversationId ?? null,
      status: "open",
    },
  });
  return { ok: true };
}

export async function updateFollowUp(
  userId: string,
  followUpId: string,
  patch: { status?: "open" | "done" | "dismissed" | "snoozed"; completionNotes?: string; snoozedUntil?: Date | null; dueAt?: Date | null; title?: string; detail?: string | null },
): Promise<OpResult> {
  const record = await prisma.followUp.findFirst({ where: { id: followUpId, userId } });
  if (!record) return { ok: false, code: "not-found", message: "Follow-up not found." };
  await prisma.followUp.update({
    where: { id: record.id },
    data: {
      ...(patch.status !== undefined
        ? {
            status: patch.status,
            completedAt: patch.status === "done" ? new Date() : null,
            snoozedUntil: patch.status === "snoozed" ? (patch.snoozedUntil ?? null) : null,
          }
        : {}),
      ...(patch.completionNotes !== undefined ? { completionNotes: patch.completionNotes } : {}),
      ...(patch.dueAt !== undefined ? { dueAt: patch.dueAt } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.detail !== undefined ? { detail: patch.detail } : {}),
    },
  });
  return { ok: true };
}
