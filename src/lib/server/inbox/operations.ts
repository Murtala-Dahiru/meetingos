import { promises as fs } from "node:fs";
import type { ComposeKind, DraftView } from "@/lib/inbox/model";
import { findInvalidAddresses } from "@/lib/inbox/addresses";
import type { AdapterParticipant, AdapterStateChange, OutgoingAttachment } from "@/lib/inbox/providers/types";
import { writeAudit } from "@/lib/server/audit";
import { randomKey } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { getAdapter } from "@/lib/server/inbox/providers";
import { describeProviderError, ProviderError } from "@/lib/server/inbox/providers/errors";
import { mapLimited } from "@/lib/server/inbox/providers/http";
import { parseAddressList } from "@/lib/server/inbox/providers/mime";
import { accountContext } from "@/lib/server/inbox/providers/tokens";
import { clearDraftFiles, draftFileKeys, MAX_ATTACHMENTS_BYTES, readDraftFiles, removeObjects } from "@/lib/server/inbox/draft-files";
import { draftToView, parseLabels } from "@/lib/server/inbox/queries";
import { refreshThread, type SyncAccount } from "@/lib/server/inbox/sync";

/**
 * Inbox write operations: triage state, drafts, sending, follow-ups. Every
 * function starts from `userId` and checks ownership of each id it is given.
 */

export type OpResult<T = undefined> =
  | { ok: true; data?: T }
  | {
      ok: false;
      code: "not-found" | "invalid" | "send-failed" | "unconfirmed" | "error";
      message: string;
    };

/* ─── Triage state ────────────────────────────────────────────────────────── */

interface TriagePatch {
  isRead?: boolean;
  isStarred?: boolean;
  archivedAt?: Date | null;
  snoozedUntil?: Date | null;
  priorityOverride?: "boost" | "mute" | null;
  lastViewedAt?: Date;
}

const MAX_BULK = 200;

/**
 * Applies a change locally, then pushes the part the provider owns. When the
 * provider rejects it, the previous local state is restored and reported, so
 * MeetingOS never shows a state the mailbox doesn't have.
 */
async function applyTriage(
  userId: string,
  conversationIds: string[],
  patch: TriagePatch,
): Promise<OpResult<{ count: number }>> {
  const states = await prisma.inboxState.findMany({
    where: { userId, conversationId: { in: conversationIds.slice(0, MAX_BULK) }, conversation: { userId } },
    include: { conversation: { select: { externalThreadId: true, account: true } } },
  });
  if (states.length === 0) return { ok: false, code: "not-found", message: "Conversation not found." };

  await prisma.inboxState.updateMany({ where: { id: { in: states.map((state) => state.id) } }, data: patch });

  const change: AdapterStateChange = {
    ...(patch.isRead !== undefined ? { isRead: patch.isRead } : {}),
    ...(patch.isStarred !== undefined ? { isStarred: patch.isStarred } : {}),
    ...(patch.archivedAt !== undefined ? { isArchived: patch.archivedAt !== null } : {}),
  };
  const remote =
    Object.keys(change).length > 0
      ? states.filter((state) => getAdapter(state.conversation.account.provider).capabilities.pushState)
      : [];
  if (remote.length === 0) return { ok: true, data: { count: states.length } };

  const contexts = new Map(
    remote.map((state) => [state.conversation.account.id, accountContext(state.conversation.account)]),
  );
  const failures = (
    await mapLimited(remote, 4, async (state) => {
      const { account, externalThreadId } = state.conversation;
      try {
        await getAdapter(account.provider).modifyThread!(contexts.get(account.id)!, externalThreadId, change);
        return null;
      } catch (error) {
        return { state, error };
      }
    })
  ).filter((item) => item !== null);
  if (failures.length === 0) return { ok: true, data: { count: states.length } };

  await prisma.$transaction(
    failures.map(({ state }) =>
      prisma.inboxState.update({
        where: { id: state.id },
        data: { isRead: state.isRead, isStarred: state.isStarred, archivedAt: state.archivedAt },
      }),
    ),
  );
  const reason = describeProviderError(failures[0]!.error);
  return {
    ok: false,
    code: "error",
    message: failures.length === states.length ? reason : `${failures.length} of ${states.length} not updated. ${reason}`,
  };
}

export function setReadState(userId: string, conversationIds: string[], isRead: boolean) {
  return applyTriage(userId, conversationIds, { isRead, ...(isRead ? { lastViewedAt: new Date() } : {}) });
}

export function setStarred(userId: string, conversationIds: string[], isStarred: boolean) {
  return applyTriage(userId, conversationIds, { isStarred });
}

export function setArchived(userId: string, conversationIds: string[], archived: boolean) {
  return applyTriage(userId, conversationIds, { archivedAt: archived ? new Date() : null, snoozedUntil: null });
}

export async function setSnoozed(userId: string, conversationId: string, until: Date | null) {
  if (until && !(until.getTime() > Date.now())) {
    return { ok: false, code: "invalid", message: "Choose a time in the future." } as const;
  }
  return applyTriage(userId, [conversationId], { snoozedUntil: until });
}

export function setPriorityOverride(userId: string, conversationId: string, override: "boost" | "mute" | null) {
  return applyTriage(userId, [conversationId], { priorityOverride: override });
}

/** Puts one of the mailbox's own labels on a conversation, or takes it off. */
export async function setLabel(userId: string, conversationId: string, labelId: string, on: boolean): Promise<OpResult> {
  const conversation = await prisma.conversation.findFirst({ where: { id: conversationId, userId }, include: { account: true } });
  if (!conversation) return { ok: false, code: "not-found", message: "Conversation not found." };
  const adapter = getAdapter(conversation.provider);
  if (!adapter.modifyThread || !parseLabels(conversation.account.labelsJson).some((label) => label.id === labelId)) {
    return { ok: false, code: "invalid", message: "This mailbox doesn't have that label anymore." };
  }
  try {
    await adapter.modifyThread(accountContext(conversation.account), conversation.externalThreadId, on ? { addLabel: labelId } : { removeLabel: labelId });
  } catch (error) {
    return { ok: false, code: "error", message: describeProviderError(error) };
  }
  // Only once the mailbox has it. The array functions keep a sync that runs right now from being overwritten.
  await (on
    ? prisma.$executeRaw`UPDATE "Conversation" SET "labels" = array_append(array_remove("labels", ${labelId}), ${labelId}) WHERE "id" = ${conversation.id}`
    : prisma.$executeRaw`UPDATE "Conversation" SET "labels" = array_remove("labels", ${labelId}) WHERE "id" = ${conversation.id}`);
  return { ok: true };
}

export async function deleteConversation(userId: string, conversationId: string): Promise<OpResult> {
  const conversation = await prisma.conversation.findFirst({
    where: { id: conversationId, userId },
    include: { account: true },
  });
  if (!conversation) return { ok: false, code: "not-found", message: "Conversation not found." };

  try {
    await getAdapter(conversation.provider).removeThread(
      accountContext(conversation.account),
      conversation.externalThreadId,
    );
  } catch (error) {
    // Already gone at the provider: finish the local removal.
    if (!(error instanceof ProviderError && error.code === "not-found")) {
      await writeAudit({
        userId,
        action: "message.delete",
        outcome: "error",
        targetType: "conversation",
        targetId: conversationId,
        metadata: { code: error instanceof ProviderError ? error.code : "internal" },
      });
      return { ok: false, code: "error", message: `${describeProviderError(error)} Nothing was deleted.` };
    }
  }

  await prisma.conversation.deleteMany({ where: { id: conversation.id, userId } });
  await writeAudit({ userId, action: "message.delete", targetType: "conversation", targetId: conversationId });
  return { ok: true };
}

/* ─── Drafts ──────────────────────────────────────────────────────────────── */

export interface DraftInput {
  draftId?: string;
  /** Sending account. Replies always use the account that holds the thread. */
  accountId?: string | null;
  conversationId?: string | null;
  /** The message being answered or forwarded. */
  replyToMessageId?: string | null;
  composeKind: ComposeKind;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  bodyPlain: string;
  scheduledAt?: Date | null;
}

const EDITABLE = ["draft", "scheduled", "failed"];

const parseStored = (json: string): string[] => {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
};

const invalidAddressMessage = (invalid: string[]) =>
  `${invalid.length === 1 ? "This address isn't" : "These addresses aren't"} valid: ${invalid.join(", ").slice(0, 160)}`;

export async function saveDraft(userId: string, input: DraftInput): Promise<OpResult<DraftView>> {
  if (input.scheduledAt) {
    if (!(input.scheduledAt.getTime() > Date.now())) {
      return { ok: false, code: "invalid", message: "Choose a send time in the future." };
    }
    if (input.to.length === 0) return { ok: false, code: "invalid", message: "Add at least one recipient." };
    const invalid = findInvalidAddresses([...input.to, ...(input.cc ?? []), ...(input.bcc ?? [])]);
    if (invalid.length > 0) return { ok: false, code: "invalid", message: invalidAddressMessage(invalid) };
  }

  const [existing, conversation, accounts] = await Promise.all([
    input.draftId ? prisma.draft.findFirst({ where: { id: input.draftId, userId } }) : null,
    input.conversationId
      ? prisma.conversation.findFirst({
          where: { id: input.conversationId, userId },
          select: {
            id: true,
            connectedAccountId: true,
            messages: { where: { id: input.replyToMessageId ?? "" }, select: { id: true } },
          },
        })
      : null,
    prisma.connectedAccount.findMany({
      where: { userId, status: { not: "disconnected" } },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
  ]);
  if (input.draftId && !existing) return { ok: false, code: "not-found", message: "Draft not found." };
  if (existing && !EDITABLE.includes(existing.state)) {
    return { ok: false, code: "invalid", message: "This message is already being sent and can't be edited." };
  }
  if (input.conversationId && !conversation) {
    return { ok: false, code: "not-found", message: "Conversation not found." };
  }
  if (input.replyToMessageId && !conversation?.messages.length) {
    return { ok: false, code: "not-found", message: "The original message is no longer available." };
  }

  const isReply = input.composeKind === "reply" || input.composeKind === "reply-all";
  const accountId =
    isReply && conversation
      ? conversation.connectedAccountId
      : (input.accountId ?? existing?.connectedAccountId ?? conversation?.connectedAccountId ?? accounts[0]?.id);
  if (!accountId || !accounts.some((account) => account.id === accountId)) {
    return { ok: false, code: "not-found", message: "Choose a connected account to send from." };
  }

  const data = {
    connectedAccountId: accountId,
    conversationId: conversation?.id ?? null,
    replyToMessageId: input.replyToMessageId ?? null,
    composeKind: input.composeKind,
    toAddresses: JSON.stringify(input.to),
    ccAddresses: JSON.stringify(input.cc ?? []),
    bccAddresses: JSON.stringify(input.bcc ?? []),
    subject: input.subject,
    bodyPlain: input.bodyPlain,
    state: input.scheduledAt ? "scheduled" : "draft",
    scheduledAt: input.scheduledAt ?? null,
    errorMessage: null,
  };
  if (!existing) {
    return { ok: true, data: draftToView(await prisma.draft.create({ data: { userId, ...data } })) };
  }
  // The state condition stops an edit from landing after a send has started.
  const updated = await prisma.draft.updateMany({
    where: { id: existing.id, userId, state: { in: EDITABLE } },
    data,
  });
  if (updated.count === 0) {
    return { ok: false, code: "invalid", message: "This message is already being sent and can't be edited." };
  }
  return { ok: true, data: draftToView(await prisma.draft.findUniqueOrThrow({ where: { id: existing.id } })) };
}

export async function deleteDraft(userId: string, draftId: string): Promise<OpResult> {
  const files = await draftFileKeys({ draftId, userId });
  const deleted = await prisma.draft.deleteMany({
    where: { id: draftId, userId, state: { in: [...EDITABLE, "unconfirmed"] } },
  });
  if (deleted.count === 1) await removeObjects(files);
  return deleted.count === 1
    ? { ok: true }
    : { ok: false, code: "not-found", message: "This draft was already sent or removed." };
}

/* ─── Sending ─────────────────────────────────────────────────────────────── */

type SendResult = OpResult<{ conversationId: string | null; alreadySent: boolean }>;

const SEND_TIMEOUT_MS = 3 * 60_000;
const MAX_RECIPIENTS = 100;

/** One address list per draft, so a retry produces the same Message-ID. */
function messageIdFor(sendKey: string, emailAddress: string): string {
  const domain = emailAddress.split("@")[1]?.replace(/[^\w.-]/g, "") || "meetingos.local";
  return `<meetingos.${sendKey.replace(/[^\w-]/g, "")}@${domain}>`;
}

function toParticipants(values: string[], seen: Set<string>): AdapterParticipant[] {
  return values.flatMap((value) => parseAddressList(value)).filter((participant) => {
    if (seen.has(participant.email)) return false;
    seen.add(participant.email);
    return true;
  });
}

export async function readAttachment(attachment: {
  externalId: string | null;
  storageKey: string;
  message: { externalMessageId: string; connectedAccount: SyncAccount };
}): Promise<Buffer> {
  const { connectedAccount: account, externalMessageId } = attachment.message;
  const adapter = getAdapter(account.provider);
  if (attachment.externalId && adapter.fetchAttachment) {
    return adapter.fetchAttachment(accountContext(account), externalMessageId, attachment.externalId);
  }
  if (!attachment.storageKey) throw new ProviderError("not-found", "Attachment content is missing");
  // Sample messages stored by earlier versions kept their files on this disk.
  return fs.readFile(attachment.storageKey);
}

/** Forwarding includes the files of the forwarded message. */
async function forwardedAttachments(userId: string, messageId: string): Promise<OutgoingAttachment[]> {
  const attachments = await prisma.attachment.findMany({
    where: { messageId, isInline: false, message: { conversation: { userId } } },
    include: { message: { include: { connectedAccount: true } } },
  });
  if (attachments.reduce((total, item) => total + item.sizeBytes, 0) > MAX_ATTACHMENTS_BYTES) {
    throw new ProviderError("rejected", "The attachments are too large to forward");
  }
  return mapLimited(attachments, 3, async (attachment) => ({
    filename: attachment.filename,
    mimeType: attachment.mimeType,
    content: await readAttachment(attachment),
  }));
}

async function markSent(
  draft: { id: string; userId: string; conversationId: string | null; connectedAccount: SyncAccount },
  sent: { externalId: string; threadExternalId: string },
): Promise<SendResult> {
  // Record the outcome before anything else can fail.
  await prisma.draft.update({
    where: { id: draft.id },
    data: { state: "sent", sentAt: new Date(), sentMessageId: sent.externalId, errorMessage: null },
  });
  await writeAudit({
    userId: draft.userId,
    action: "message.send",
    targetType: "draft",
    targetId: draft.id,
    metadata: { provider: draft.connectedAccount.provider },
  });
  await clearDraftFiles(draft.id).catch(() => undefined);
  // Showing the sent message is a convenience; the next sync also brings it.
  const conversationId = await refreshThread(draft.connectedAccount, sent.threadExternalId).catch(() => null);
  return { ok: true, data: { conversationId: conversationId ?? draft.conversationId, alreadySent: false } };
}

/**
 * Sends a draft at most once.
 *
 * One conditional update claims the draft, so of two simultaneous requests
 * only one reaches the provider. When the provider's answer is lost, the draft
 * becomes "unconfirmed": the next attempt first looks the message up by its
 * Message-ID, and sends again only when the user explicitly asks for it.
 */
export async function sendDraft(
  userId: string,
  draftId: string,
  options: { resendUnconfirmed?: boolean; attachments?: OutgoingAttachment[] } = {},
): Promise<SendResult> {
  const draft = await prisma.draft.findFirst({
    where: { id: draftId, userId },
    include: { connectedAccount: true, conversation: true },
  });
  if (!draft) return { ok: false, code: "not-found", message: "Draft not found." };
  if (draft.state === "sent") {
    return { ok: true, data: { conversationId: draft.conversationId, alreadySent: true } };
  }

  const seen = new Set<string>();
  const [toList, ccList, bccList] = [draft.toAddresses, draft.ccAddresses, draft.bccAddresses].map(parseStored);
  const invalid = findInvalidAddresses([...toList!, ...ccList!, ...bccList!]);
  if (invalid.length > 0) return { ok: false, code: "invalid", message: invalidAddressMessage(invalid) };
  const to = toParticipants(toList!, seen);
  const cc = toParticipants(ccList!, seen);
  const bcc = toParticipants(bccList!, seen);
  if (to.length === 0) return { ok: false, code: "invalid", message: "Add at least one recipient before sending." };
  if (seen.size > MAX_RECIPIENTS) {
    return { ok: false, code: "invalid", message: `A message can have up to ${MAX_RECIPIENTS} recipients.` };
  }

  const account = draft.connectedAccount;
  const adapter = getAdapter(account.provider);
  const context = accountContext(account);

  /* An earlier attempt may have gone through: find out before doing anything. */
  const stalled =
    draft.state === "sending" && Date.now() - (draft.sendStartedAt?.getTime() ?? 0) > SEND_TIMEOUT_MS;
  if (draft.state === "unconfirmed" || stalled) {
    try {
      const found = draft.sendKey
        ? await adapter.findSent(context, messageIdFor(draft.sendKey, account.emailAddress))
        : null;
      if (found) return markSent({ ...draft, connectedAccount: account }, found);
    } catch (error) {
      return { ok: false, code: "unconfirmed", message: describeProviderError(error) };
    }
    if (!options.resendUnconfirmed) {
      await prisma.draft.updateMany({
        where: { id: draft.id, state: { in: ["sending", "unconfirmed"] } },
        data: { state: "unconfirmed" },
      });
      return {
        ok: false,
        code: "unconfirmed",
        message: "The provider didn't confirm this message. Check your Sent folder before sending it again.",
      };
    }
  } else if (draft.state === "sending") {
    return { ok: false, code: "send-failed", message: "This message is being sent right now." };
  }

  const sendKey = draft.sendKey ?? randomKey(18);
  const claimed = await prisma.draft.updateMany({
    where: { id: draft.id, userId, state: draft.state, updatedAt: draft.updatedAt },
    data: { state: "sending", sendKey, sendStartedAt: new Date(), errorMessage: null },
  });
  if (claimed.count !== 1) {
    const current = await prisma.draft.findUnique({ where: { id: draft.id }, select: { state: true } });
    return current?.state === "sent"
      ? { ok: true, data: { conversationId: draft.conversationId, alreadySent: true } }
      : { ok: false, code: "send-failed", message: "This message is being sent right now." };
  }

  let sent;
  try {
    const isReply = draft.composeKind === "reply" || draft.composeKind === "reply-all";
    const thread = isReply && draft.conversation?.connectedAccountId === account.id ? draft.conversation : null;
    const history = thread
      ? await prisma.message.findMany({
          where: { conversationId: thread.id },
          orderBy: { sentAt: "asc" },
          select: { id: true, externalMessageId: true, headerMessageId: true },
        })
      : [];
    const target = history.find((message) => message.id === draft.replyToMessageId) ?? history[history.length - 1];
    const attachments = [
      ...(draft.composeKind === "forward" && draft.replyToMessageId ? await forwardedAttachments(userId, draft.replyToMessageId) : []),
      ...(await readDraftFiles(draft.id)),
      ...(options.attachments ?? []),
    ];
    if (attachments.reduce((total, item) => total + item.content.byteLength, 0) > MAX_ATTACHMENTS_BYTES) {
      throw new ProviderError("rejected", "The attachments are too large together. A message can carry up to 18 MB.");
    }
    sent = await adapter.send(context, {
      to,
      cc,
      bcc,
      subject: draft.subject,
      bodyPlain: draft.bodyPlain,
      attachments,
      messageIdHeader: messageIdFor(sendKey, account.emailAddress),
      ...(thread
        ? {
            threadExternalId: thread.externalThreadId,
            replyToExternalId: target?.externalMessageId,
            inReplyToHeader: target?.headerMessageId ?? undefined,
            references: history.flatMap((message) => (message.headerMessageId ? [message.headerMessageId] : [])).slice(-20),
          }
        : {}),
    });
  } catch (error) {
    const unclear = error instanceof ProviderError && error.ambiguous;
    const message = unclear
      ? "The provider didn't confirm this message. Check your Sent folder before sending it again."
      : error instanceof ProviderError && error.code === "rejected"
        ? error.message
        : describeProviderError(error);
    await prisma.draft.update({
      where: { id: draft.id },
      data: { state: unclear ? "unconfirmed" : "failed", errorMessage: message.slice(0, 300) },
    });
    await writeAudit({
      userId,
      action: "message.send",
      outcome: "error",
      targetType: "draft",
      targetId: draft.id,
      metadata: { code: error instanceof ProviderError ? error.code : "internal", unclear },
    });
    return { ok: false, code: unclear ? "unconfirmed" : "send-failed", message: `${message} Your draft is saved.` };
  }
  return markSent({ ...draft, connectedAccount: account }, sent);
}

/** Sends scheduled drafts that are due, for one user or for everyone. */
export async function dispatchDueScheduledDrafts(userId?: string): Promise<number> {
  const due = await prisma.draft.findMany({
    where: { ...(userId ? { userId } : {}), state: "scheduled", scheduledAt: { lte: new Date() } },
    orderBy: { scheduledAt: "asc" },
    take: 50,
    select: { id: true, userId: true },
  });
  const results = await mapLimited(due, 3, async (draft) => {
    const result = await sendDraft(draft.userId, draft.id);
    if (!result.ok) {
      if (result.code === "invalid") {
        await prisma.draft.updateMany({
          where: { id: draft.id, state: "scheduled" },
          data: { state: "failed", errorMessage: result.message },
        });
      }
      await prisma.notification.create({
        data: {
          userId: draft.userId,
          kind: "system",
          title: "A scheduled message wasn't sent",
          body: result.message.slice(0, 200),
          href: "/inbox?view=drafts",
        },
      });
    }
    return result.ok;
  });
  return results.filter(Boolean).length;
}

/* ─── Follow-ups (Part 6.4) ───────────────────────────────────────────────── */

export async function confirmFollowUp(userId: string, followUpId: string): Promise<OpResult> {
  const record = await prisma.followUp.findFirst({ where: { id: followUpId, userId } });
  if (!record) return { ok: false, code: "not-found", message: "Follow-up not found." };
  await prisma.followUp.update({
    where: { id: record.id },
    data: { origin: "confirmed", status: "open", snoozedUntil: null },
  });
  return { ok: true };
}

export async function createFollowUp(
  userId: string,
  input: {
    title: string;
    detail?: string | null;
    dueAt?: Date | null;
    conversationId?: string | null;
    /** The caller checked that this contact is the user's. */
    contactId?: string | null;
    reminderAt?: Date | null;
    direction?: "mine" | "theirs" | "waiting";
  },
): Promise<OpResult> {
  if (!input.title.trim()) return { ok: false, code: "invalid", message: "Give the follow-up a title." };
  if (input.conversationId) {
    const owned = await prisma.conversation.count({ where: { id: input.conversationId, userId } });
    if (owned === 0) return { ok: false, code: "not-found", message: "Conversation not found." };
  }
  await prisma.followUp.create({
    data: {
      userId,
      origin: "user",
      title: input.title.trim().slice(0, 200),
      detail: input.detail?.trim() || null,
      dueAt: input.dueAt ?? null,
      conversationId: input.conversationId ?? null,
      contactId: input.contactId ?? null,
      reminderAt: input.reminderAt ?? null,
      direction: input.direction ?? "mine",
      status: "open",
    },
  });
  return { ok: true };
}

export async function updateFollowUp(
  userId: string,
  followUpId: string,
  patch: { status?: "open" | "done" | "dismissed" | "snoozed"; completionNotes?: string; snoozedUntil?: Date | null; dueAt?: Date | null; reminderAt?: Date | null; direction?: "mine" | "theirs" | "waiting"; title?: string; detail?: string | null },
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
      ...(patch.reminderAt !== undefined ? { reminderAt: patch.reminderAt } : {}),
      ...(patch.direction !== undefined ? { direction: patch.direction } : {}),
      // A new time deserves a new reminder.
      ...(patch.dueAt !== undefined || patch.reminderAt !== undefined || patch.status === "snoozed" || patch.status === "open" ? { reminderNotifiedAt: null } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.detail !== undefined ? { detail: patch.detail } : {}),
    },
  });
  return { ok: true };
}
