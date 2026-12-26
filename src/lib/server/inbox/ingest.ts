import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import type { AdapterMessage, AdapterThread } from "@/lib/inbox/providers/types";
import { prisma } from "@/lib/server/db";
import { htmlToPlainText, sanitizeEmailHtml } from "@/lib/server/sanitize";

/**
 * Writes provider threads to the database, one atomic batch per page.
 *
 * Messages are immutable in email, so only unseen messages are written and
 * messages that left the thread are removed. If another process stored the
 * same message first, the unique keys reject the batch; it is rebuilt from
 * the current rows and tried again, so duplicates cannot appear.
 */

export interface IngestAccount {
  id: string;
  userId: string;
  provider: string;
  emailAddress: string;
}

export interface IngestResult {
  /** Conversations whose content changed. */
  changedIds: string[];
  /** Existing or new conversations that received an incoming message. */
  receivedIds: string[];
}

function messageRows(account: IngestAccount, conversationId: string, message: AdapterMessage) {
  const id = randomUUID();
  const html = message.bodyHtml ? sanitizeEmailHtml(message.bodyHtml) : null;
  const plain = message.bodyPlain || (message.bodyHtml ? htmlToPlainText(message.bodyHtml) : "");
  const participants = [
    { role: "from", ...message.from },
    ...message.to.map((item) => ({ role: "to", ...item })),
    ...(message.cc ?? []).map((item) => ({ role: "cc", ...item })),
  ];
  // Files stay with the provider and are fetched when somebody opens one.
  const attachments = (message.attachments ?? []).map((attachment) => ({
    id: randomUUID(),
    messageId: id,
    filename: attachment.filename.slice(0, 255),
    mimeType: attachment.mimeType,
    isInline: attachment.isInline,
    contentId: attachment.contentId ?? null,
    externalId: attachment.externalId ?? null,
    storageKey: "",
    sizeBytes: attachment.sizeBytes ?? 0,
  }));
  return {
    message: {
      id,
      conversationId,
      connectedAccountId: account.id,
      externalMessageId: message.externalId,
      headerMessageId: message.headerMessageId ?? null,
      inReplyToHeader: message.inReplyToHeader ?? null,
      sentAt: new Date(message.sentAt),
      isFromOwner: isFromOwner(account, message),
      bodySource: html ? "html" : "text",
      bodyPlain: plain,
      bodyHtmlSanitized: html,
      snippet: (message.snippet || plain.replace(/\s+/g, " ")).slice(0, 180),
      sizeBytes: Buffer.byteLength(plain) + Buffer.byteLength(html ?? ""),
    },
    participants: participants.map((item) => ({
      messageId: id,
      role: item.role,
      name: item.name.slice(0, 200),
      emailAddress: item.email.toLowerCase(),
    })),
    attachments,
  };
}

const isFromOwner = (account: IngestAccount, message: AdapterMessage) =>
  message.isFromOwner ?? message.from.email.toLowerCase() === account.emailAddress.toLowerCase();

async function writeBatch(account: IngestAccount, threads: AdapterThread[]): Promise<IngestResult> {
  const existing = new Map(
    (
      await prisma.conversation.findMany({
        where: { connectedAccountId: account.id, externalThreadId: { in: threads.map((thread) => thread.externalId) } },
        select: {
          id: true,
          externalThreadId: true,
          sourceVersion: true,
          inboxStates: { where: { userId: account.userId }, select: { archivedAt: true } },
          messages: { select: { id: true, externalMessageId: true } },
        },
      })
    ).map((conversation) => [conversation.externalThreadId, conversation]),
  );

  const now = new Date();
  const result: IngestResult = { changedIds: [], receivedIds: [] };
  const conversations: Prisma.ConversationCreateManyInput[] = [];
  const states: Prisma.InboxStateCreateManyInput[] = [];
  const messages: Prisma.MessageCreateManyInput[] = [];
  const participants: Prisma.MessageParticipantCreateManyInput[] = [];
  const attachments: Prisma.AttachmentCreateManyInput[] = [];
  const goneMessageIds: string[] = [];
  const updates: Prisma.PrismaPromise<unknown>[] = [];

  for (const thread of threads) {
    const known = existing.get(thread.externalId);
    if ((known && known.sourceVersion === thread.version) || thread.messages.length === 0) continue;

    const conversationId = known?.id ?? randomUUID();
    const knownIds = new Set(known?.messages.map((message) => message.externalMessageId));
    const fresh = thread.messages.filter((message) => !knownIds.has(message.externalId));
    const currentIds = new Set(thread.messages.map((message) => message.externalId));
    goneMessageIds.push(
      ...(known?.messages.filter((message) => !currentIds.has(message.externalMessageId)).map((message) => message.id) ?? []),
    );

    for (const message of fresh) {
      const rows = messageRows(account, conversationId, message);
      messages.push(rows.message);
      participants.push(...rows.participants);
      attachments.push(...rows.attachments);
    }

    const times = thread.messages.map((message) => new Date(message.sentAt).getTime());
    const last = thread.messages[times.indexOf(Math.max(...times))]!;
    const fields = {
      subject: thread.subject,
      senderName: thread.counterparty.name,
      senderEmail: thread.counterparty.email.toLowerCase(),
      snippet: (last.snippet || last.bodyPlain.replace(/\s+/g, " ")).slice(0, 180),
      messageCount: thread.messages.length,
      hasAttachments: thread.messages.some((message) => message.attachments?.some((item) => !item.isInline)),
      lastMessageAt: new Date(Math.max(...times)),
      firstMessageAt: new Date(Math.min(...times)),
      folder: thread.folder,
      sourceVersion: thread.version,
      labels: thread.labels ?? [],
    };
    const received = fresh.some((message) => !isFromOwner(account, message));
    result.changedIds.push(conversationId);
    if (received) result.receivedIds.push(conversationId);

    if (!known) {
      conversations.push({
        id: conversationId,
        userId: account.userId,
        connectedAccountId: account.id,
        provider: account.provider,
        externalThreadId: thread.externalId,
        ...fields,
      });
      states.push({
        userId: account.userId,
        conversationId,
        isRead: thread.state?.isRead ?? thread.folder === "sent",
        isStarred: thread.state?.isStarred ?? false,
        archivedAt: thread.state?.isArchived ? now : null,
      });
      continue;
    }

    updates.push(prisma.conversation.update({ where: { id: conversationId }, data: fields }));
    // Provider state wins when there is one. Otherwise a new incoming message
    // brings the conversation back to the inbox, unread. Either ends a snooze.
    const statePatch = thread.state
      ? {
          isRead: thread.state.isRead,
          isStarred: thread.state.isStarred,
          archivedAt: thread.state.isArchived ? (known.inboxStates[0]?.archivedAt ?? now) : null,
          ...(received ? { snoozedUntil: null } : {}),
        }
      : received
        ? { isRead: false, archivedAt: null, snoozedUntil: null }
        : null;
    if (statePatch) {
      updates.push(
        prisma.inboxState.updateMany({ where: { userId: account.userId, conversationId }, data: statePatch }),
      );
    }
  }

  if (result.changedIds.length === 0) return result;
  await prisma.$transaction([
    ...(conversations.length ? [prisma.conversation.createMany({ data: conversations })] : []),
    ...(states.length ? [prisma.inboxState.createMany({ data: states })] : []),
    ...updates,
    ...(goneMessageIds.length ? [prisma.message.deleteMany({ where: { id: { in: goneMessageIds } } })] : []),
    ...(messages.length ? [prisma.message.createMany({ data: messages })] : []),
    ...(participants.length ? [prisma.messageParticipant.createMany({ data: participants })] : []),
    ...(attachments.length ? [prisma.attachment.createMany({ data: attachments })] : []),
  ]);
  return result;
}

export async function ingestThreads(account: IngestAccount, threads: AdapterThread[]): Promise<IngestResult> {
  if (threads.length === 0) return { changedIds: [], receivedIds: [] };
  // A provider may repeat a thread within a page; the last copy is the newest.
  const unique = [...new Map(threads.map((thread) => [thread.externalId, thread])).values()];
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await writeBatch(account, unique);
    } catch (error) {
      const conflict = error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
      if (!conflict || attempt >= 2) throw error;
    }
  }
}
