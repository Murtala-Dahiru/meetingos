import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/server/db";
import { sanitizeEmailHtml, htmlToPlainText } from "@/lib/server/sanitize";
import type {
  AdapterAccountContext,
  AdapterThread,
  EmailProviderAdapter,
} from "@/lib/inbox/providers/types";
import { devAdapter } from "@/lib/inbox/providers/dev/adapter";
import type { ProviderId } from "@/lib/inbox/model";
import { recomputePriority } from "@/lib/server/inbox/priority";
import { upsertFollowUpSuggestions } from "@/lib/server/inbox/followups";
import { upsertContactsFromSightings, type ParticipantSighting } from "@/lib/server/inbox/contacts";
import { writeAudit } from "@/lib/server/audit";

/**
 * Synchronization engine (Part 3.3).
 *
 * Guarantees:
 * - Idempotent: upserts are keyed on (connectedAccountId, external*Id), so
 *   re-delivered changes never duplicate rows. Re-running a completed sync
 *   with the same cursor is a no-op.
 * - Durable: every run is recorded as a SyncJob with counts and outcome.
 * - Resumable: cursors (SyncCursor) survive restarts; pagination is bounded.
 * - Provider deletions: threads the adapter reports removed are deleted
 *   locally, matching provider truth.
 * - Retries: retryable adapter failures back off exponentially (3 attempts).
 *
 * The engine never trusts adapter HTML: bodies are sanitized at ingest.
 */

const ATTACHMENT_DIR = path.join(process.cwd(), ".data", "attachments");
const MAX_PAGES_PER_RUN = 50;
const BACKOFF_BASE_MS = 400;

export function getAdapter(provider: ProviderId): EmailProviderAdapter {
  if (provider === "dev") return devAdapter;
  // Gmail and Outlook adapters are credential-gated (see providers/registry).
  // They can only be constructed with configured OAuth credentials; the
  // connect flow refuses them earlier. Reaching this throw is a bug.
  throw new Error(`No adapter available for provider "${provider}" — connect is blocked without credentials.`);
}

function accountContext(account: {
  userId: string;
  id: string;
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
}): AdapterAccountContext {
  return {
    userId: account.userId,
    connectedAccountId: account.id,
    externalAccountId: account.externalAccountId,
    emailAddress: account.emailAddress,
    displayName: account.displayName,
  };
}

async function safeFilename(filename: string): Promise<string> {
  const base = path.basename(filename).replace(/[^\w.\- ]+/g, "_").trim();
  return base || "attachment";
}

async function storeAttachment(messageId: string, filename: string, contentBase64: string): Promise<{ storageKey: string; sizeBytes: number }> {
  const dir = path.join(ATTACHMENT_DIR, messageId);
  await fs.mkdir(dir, { recursive: true });
  const safe = await safeFilename(filename);
  const storageKey = path.join(dir, safe);
  const buffer = Buffer.from(contentBase64, "base64");
  await fs.writeFile(storageKey, buffer);
  return { storageKey, sizeBytes: buffer.byteLength };
}

/**
 * Upserts one provider thread and its messages. Returns the conversation id
 * and whether anything actually changed (version comparison).
 */
async function upsertThread(
  account: { id: string; userId: string; provider: string },
  ownerEmail: string,
  thread: AdapterThread,
): Promise<{ conversationId: string; changed: boolean }> {
  const existing = await prisma.conversation.findUnique({
    where: { connectedAccountId_externalThreadId: { connectedAccountId: account.id, externalThreadId: thread.externalId } },
  });

  // Threads whose version is unchanged still need their InboxState ensured
  // (first sight), but no message work.
  const unchanged = existing?.sourceVersion === thread.version;

  const lastMessage = thread.messages[thread.messages.length - 1]!;
  const lastSentAt = new Date(thread.messages.reduce((latest, message) => (message.sentAt > latest ? message.sentAt : latest), thread.messages[0]!.sentAt));
  const firstSentAt = new Date(thread.messages.reduce((earliest, message) => (message.sentAt < earliest ? message.sentAt : earliest), thread.messages[0]!.sentAt));
  const hasAttachments = thread.messages.some((message) => (message.attachments?.length ?? 0) > 0);

  const conversation = await prisma.conversation.upsert({
    where: { connectedAccountId_externalThreadId: { connectedAccountId: account.id, externalThreadId: thread.externalId } },
    create: {
      userId: account.userId,
      connectedAccountId: account.id,
      provider: account.provider,
      externalThreadId: thread.externalId,
      subject: thread.subject,
      senderName: thread.counterparty.name,
      senderEmail: thread.counterparty.email,
      snippet: lastMessage.snippet,
      messageCount: thread.messages.length,
      hasAttachments,
      lastMessageAt: lastSentAt,
      firstMessageAt: firstSentAt,
      folder: thread.folder,
      sourceVersion: thread.version,
    },
    update: unchanged
      ? {}
      : {
          subject: thread.subject,
          senderName: thread.counterparty.name,
          senderEmail: thread.counterparty.email,
          snippet: lastMessage.snippet,
          messageCount: thread.messages.length,
          hasAttachments,
          lastMessageAt: lastSentAt,
          folder: thread.folder,
          sourceVersion: thread.version,
        },
  });

  // Ensure a triage state row exists (default: unread, inbox).
  await prisma.inboxState.upsert({
    where: { userId_conversationId: { userId: account.userId, conversationId: conversation.id } },
    create: { userId: account.userId, conversationId: conversation.id, isRead: false },
    update: {},
  });

  if (unchanged && existing) {
    return { conversationId: conversation.id, changed: false };
  }

  const sightings: ParticipantSighting[] = [];

  for (const message of thread.messages) {
    const bodyHtmlSanitized = message.bodyHtml ? sanitizeEmailHtml(message.bodyHtml) : null;
    const bodyPlain = message.bodyPlain || (message.bodyHtml ? htmlToPlainText(message.bodyHtml) : "");

    const record = await prisma.message.upsert({
      where: { connectedAccountId_externalMessageId: { connectedAccountId: account.id, externalMessageId: message.externalId } },
      create: {
        conversationId: conversation.id,
        connectedAccountId: account.id,
        externalMessageId: message.externalId,
        headerMessageId: message.headerMessageId ?? null,
        inReplyToHeader: message.inReplyToHeader ?? null,
        sentAt: new Date(message.sentAt),
        isFromOwner: message.from.email.toLowerCase() === ownerEmail.toLowerCase(),
        bodySource: bodyHtmlSanitized ? "html" : "text",
        bodyPlain,
        bodyHtmlSanitized,
        snippet: message.snippet || bodyPlain.slice(0, 180),
        sizeBytes: bodyPlain.length + (bodyHtmlSanitized?.length ?? 0),
      },
      update: {
        sentAt: new Date(message.sentAt),
        bodySource: bodyHtmlSanitized ? "html" : "text",
        bodyPlain,
        bodyHtmlSanitized,
        snippet: message.snippet || bodyPlain.slice(0, 180),
      },
    });

    // Participants: rebuild (small, idempotent).
    await prisma.messageParticipant.deleteMany({ where: { messageId: record.id } });
    const rows = [
      { role: "from", participant: message.from },
      ...message.to.map((participant) => ({ role: "to" as const, participant })),
      ...(message.cc ?? []).map((participant) => ({ role: "cc" as const, participant })),
    ];
    if (rows.length > 0) {
      await prisma.messageParticipant.createMany({
        data: rows.map(({ role, participant }) => ({
          messageId: record.id,
          role,
          name: participant.name,
          emailAddress: participant.email.toLowerCase(),
        })),
      });
      for (const { role, participant } of rows) {
        sightings.push({ email: participant.email, name: participant.name, role, sentAt: new Date(message.sentAt) });
      }
    }

    // Attachments: rebuild + write files (content-addressed by message id).
    await prisma.attachment.deleteMany({ where: { messageId: record.id } });
    for (const attachment of message.attachments ?? []) {
      const { storageKey, sizeBytes } = await storeAttachment(record.id, attachment.filename, attachment.contentBase64);
      await prisma.attachment.create({
        data: {
          messageId: record.id,
          filename: attachment.filename,
          mimeType: attachment.mimeType,
          sizeBytes,
          storageKey,
          isInline: attachment.isInline,
          contentId: attachment.contentId ?? null,
        },
      });
    }
  }

  return { conversationId: conversation.id, changed: true };
}

export interface SyncOutcome {
  jobId: string;
  kind: string;
  status: "succeeded" | "failed";
  fetched: number;
  upserted: number;
  removed: number;
  error: string | null;
}

/**
 * Runs a full synchronization for one account. Initial: cursor null, pull
 * everything. Incremental: pull changes since the stored cursor. Reconcile:
 * full re-pull (used after long gaps or provider webhook loss).
 */
export async function runSync(
  account: {
    id: string;
    userId: string;
    provider: string;
    externalAccountId: string;
    emailAddress: string;
    displayName: string;
  },
  kind: "initial" | "incremental" | "reconcile",
): Promise<SyncOutcome> {
  const adapter = getAdapter(account.provider as never);
  const ctx = accountContext(account);

  const job = await prisma.syncJob.create({
    data: { connectedAccountId: account.id, kind, status: "running" },
  });

  let fetched = 0;
  let upserted = 0;
  let removed = 0;
  const changedConversationIds: string[] = [];

  try {
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { status: "syncing", lastSyncError: null },
    });

    const storedCursor =
      kind === "initial" || kind === "reconcile"
        ? null
        : (await prisma.syncCursor.findUnique({
            where: { connectedAccountId_key: { connectedAccountId: account.id, key: "threads" } },
          }))?.value ?? null;

    let pageCursor: string | null = storedCursor;
    let finalCursor = storedCursor ?? "0";
    let pages = 0;

    while (pages < MAX_PAGES_PER_RUN) {
      pages += 1;
      const batch = await withBackoff(() => adapter.listThreads(ctx, pageCursor));
      fetched += batch.threads.length;

      for (const thread of batch.threads) {
        const result = await upsertThread(account, account.emailAddress, thread);
        if (result.changed) {
          upserted += 1;
          changedConversationIds.push(result.conversationId);
        }
      }

      for (const removedId of batch.removedExternalIds) {
        await prisma.conversation.deleteMany({
          where: { connectedAccountId: account.id, externalThreadId: removedId },
        });
        removed += 1;
      }

      finalCursor = batch.syncedCursor;
      if (!batch.hasMore || batch.nextCursor === null) break;
      pageCursor = batch.nextCursor;
    }

    await prisma.syncCursor.upsert({
      where: { connectedAccountId_key: { connectedAccountId: account.id, key: "threads" } },
      create: { connectedAccountId: account.id, key: "threads", value: finalCursor },
      update: { value: finalCursor },
    });

    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { status: "connected", lastSyncAt: new Date(), lastSyncError: null },
    });

    await prisma.syncJob.update({
      where: { id: job.id },
      data: { status: "succeeded", fetched, upserted, removed, finishedAt: new Date() },
    });

    await writeAudit({
      userId: account.userId,
      action: "inbox.sync",
      targetType: "connectedAccount",
      targetId: account.id,
      metadata: { kind, fetched, upserted, removed },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown synchronization error";
    await prisma.connectedAccount.update({
      where: { id: account.id },
      data: { status: "error", lastSyncError: message.slice(0, 300) },
    }).catch(() => undefined);
    await prisma.syncJob.update({
      where: { id: job.id },
      data: { status: "failed", error: message.slice(0, 500), fetched, upserted, removed, finishedAt: new Date() },
    }).catch(() => undefined);
    await writeAudit({
      userId: account.userId,
      action: "inbox.sync",
      targetType: "connectedAccount",
      targetId: account.id,
      outcome: "error",
      metadata: { kind, message: message.slice(0, 200) },
    });
    return { jobId: job.id, kind, status: "failed", fetched, upserted, removed, error: message };
  }

  // Derived layers run after the job closes — slow intelligence never blocks
  // the sync record, and failures here are logged, not fatal.
  try {
    if (changedConversationIds.length > 0) {
      await recomputePriority(changedConversationIds);
      const conversations = await prisma.conversation.findMany({
        where: { id: { in: changedConversationIds } },
        include: { messages: { orderBy: { sentAt: "asc" }, include: { participants: true } } },
      });
      for (const conversation of conversations) {
        await upsertFollowUpSuggestions(account.userId, {
          conversationId: conversation.id,
          subject: conversation.subject,
          messages: conversation.messages.map((message) => ({
            sentAt: message.sentAt,
            isFromOwner: message.isFromOwner,
            fromName:
              message.participants.find((participant) => participant.role === "from")?.name ?? "Sender",
            bodyPlain: message.bodyPlain,
          })),
        });
        const sightings: ParticipantSighting[] = [];
        for (const message of conversation.messages) {
          for (const participant of message.participants) {
            sightings.push({
              email: participant.emailAddress,
              name: participant.name,
              role: participant.role,
              sentAt: message.sentAt,
            });
          }
        }
        await upsertContactsFromSightings(account.userId, account.emailAddress, sightings);
      }
    }
  } catch (error) {
    console.error("[sync] derived layers failed", error instanceof Error ? error.message : error);
  }

  return { jobId: job.id, kind, status: "succeeded", fetched, upserted, removed, error: null };
}

/** Retryable adapter calls with exponential backoff (Part 3.3). */
async function withBackoff<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      lastError = error;
      const retryable = (error as { retryable?: boolean }).retryable !== false;
      if (!retryable) throw error;
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, BACKOFF_BASE_MS * 2 ** attempt));
      }
    }
  }
  throw lastError;
}

/** Freshness window for activity-triggered incremental syncs. */
const STALE_AFTER_MS = 5 * 60_000;
/** After a day without syncs, do a full reconciliation pass instead. */
const RECONCILE_AFTER_MS = 24 * 60 * 60_000;

/**
 * Activity-triggered reconciliation: called when the inbox renders. Cheap
 * (per-account staleness check) and bounded to one incremental run.
 */
export async function maybeSyncStaleAccounts(userId: string): Promise<void> {
  const accounts = await prisma.connectedAccount.findMany({
    where: { userId, status: { in: ["connected", "error"] } },
  });
  for (const account of accounts) {
    const lastSync = account.lastSyncAt?.getTime() ?? 0;
    const age = Date.now() - lastSync;
    if (lastSync === 0) {
      await runSync(account, "initial");
    } else if (age > RECONCILE_AFTER_MS) {
      await runSync(account, "reconcile");
    } else if (age > STALE_AFTER_MS) {
      await runSync(account, "incremental");
    }
  }
}
