import { notifyPeople } from "@/lib/server/settings/notices";
import { randomUUID } from "node:crypto";
import type { AdapterAccountContext, EmailProviderAdapter } from "@/lib/inbox/providers/types";
import { PRIORITY_THRESHOLD } from "@/lib/inbox/model";
import { hasCriteria, parseSearch } from "@/lib/inbox/search";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { upsertContactsFromSightings } from "@/lib/server/inbox/contacts";
import { syncFollowUpSuggestions } from "@/lib/server/inbox/followups";
import { ingestThreads } from "@/lib/server/inbox/ingest";
import { parseLabels } from "@/lib/server/inbox/queries";
import { recomputePriority } from "@/lib/server/inbox/priority";
import { getAdapter } from "@/lib/server/inbox/providers";
import { describeProviderError, ProviderError } from "@/lib/server/inbox/providers/errors";
import { mapLimited } from "@/lib/server/inbox/providers/http";
import { accountContext } from "@/lib/server/inbox/providers/tokens";

/**
 * Synchronization engine.
 *
 * - One run per account: a run holds a lease that expires if its process dies.
 * - Resumable: when a run reaches its time limit it stores the page position
 *   and the next run continues there. The incremental position is saved only
 *   after the last page, so an interrupted run never skips mail.
 * - Repeatable: threads are written by provider id; repeats change nothing.
 * - Self-correcting: a daily full pass finds changes that notifications or the
 *   incremental log missed, and checks threads the provider no longer lists.
 */

export { getAdapter };

export interface SyncAccount {
  id: string;
  userId: string;
  provider: string;
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
}

export type SyncKind = "initial" | "incremental" | "reconcile";

export interface SyncOutcome {
  jobId: string | null;
  kind: string;
  /** "skipped": another run holds the lease for this account. */
  status: "succeeded" | "failed" | "skipped";
  /** False when more pages remain for the next run. */
  complete: boolean;
  fetched: number;
  upserted: number;
  removed: number;
  error: string | null;
}

const LEASE_MS = 2 * 60_000;
const RUN_BUDGET_MS = 40_000;
const POSITION = "threads";
const PAGE = "page";
const VERIFY_LIMIT = 100;

/* ─── Lease ───────────────────────────────────────────────────────────────── */

async function acquireLease(accountId: string): Promise<string | null> {
  const token = randomUUID();
  const claimed = await prisma.connectedAccount.updateMany({
    where: {
      id: accountId,
      status: { notIn: ["disconnected", "needs-reconnect"] },
      OR: [{ syncLeaseUntil: null }, { syncLeaseUntil: { lt: new Date() } }],
    },
    data: { syncLeaseToken: token, syncLeaseUntil: new Date(Date.now() + LEASE_MS), status: "syncing" },
  });
  return claimed.count === 1 ? token : null;
}

async function renewLease(accountId: string, token: string): Promise<void> {
  const renewed = await prisma.connectedAccount.updateMany({
    where: { id: accountId, syncLeaseToken: token },
    data: { syncLeaseUntil: new Date(Date.now() + LEASE_MS) },
  });
  if (renewed.count !== 1) throw new Error("The sync lease was lost");
}

/* ─── Cursors ─────────────────────────────────────────────────────────────── */

async function readCursors(accountId: string) {
  const rows = await prisma.syncCursor.findMany({ where: { connectedAccountId: accountId } });
  return {
    position: rows.find((row) => row.key === POSITION)?.value ?? null,
    page: rows.find((row) => row.key === PAGE)?.value ?? null,
  };
}

async function writeCursor(accountId: string, key: string, value: string): Promise<void> {
  await prisma.syncCursor.upsert({
    where: { connectedAccountId_key: { connectedAccountId: accountId, key } },
    create: { connectedAccountId: accountId, key, value },
    update: { value },
  });
}

/* ─── Derived data ────────────────────────────────────────────────────────── */

/** Priority, follow-up suggestions and contacts for changed conversations. */
async function refreshDerived(account: SyncAccount, changedIds: string[], receivedIds: string[], notify: boolean) {
  if (changedIds.length === 0) return;
  const conversations = await prisma.conversation.findMany({
    where: { id: { in: changedIds }, userId: account.userId },
    select: {
      id: true,
      subject: true,
      messages: {
        orderBy: { sentAt: "asc" },
        select: {
          sentAt: true,
          isFromOwner: true,
          bodyPlain: true,
          participants: { select: { role: true, name: true, emailAddress: true } },
        },
      },
    },
  });
  await Promise.all([
    recomputePriority(changedIds),
    syncFollowUpSuggestions(
      account.userId,
      conversations.map((conversation) => ({
        conversationId: conversation.id,
        subject: conversation.subject,
        messages: conversation.messages.map((message) => ({
          sentAt: message.sentAt,
          isFromOwner: message.isFromOwner,
          fromName: message.participants.find((item) => item.role === "from")?.name ?? "Sender",
          bodyPlain: message.bodyPlain,
        })),
      })),
    ),
    upsertContactsFromSightings(
      account.userId,
      account.emailAddress,
      conversations.flatMap((conversation) =>
        conversation.messages.flatMap((message) =>
          message.participants.map((item) => ({
            email: item.emailAddress,
            name: item.name,
            role: item.role,
            sentAt: message.sentAt,
          })),
        ),
      ),
    ),
  ]);

  if (!notify || receivedIds.length === 0) return;
  const important = await prisma.conversation.findMany({
    where: {
      id: { in: receivedIds },
      priorityScore: { gte: PRIORITY_THRESHOLD },
      inboxStates: { some: { userId: account.userId, isRead: false } },
    },
    select: { id: true, subject: true, senderName: true },
    take: 5,
  });
  if (important.length > 0) {
    await notifyPeople("mail", important.map((conversation) => ({
      userId: account.userId,
      kind: "inbox",
      title: `${conversation.senderName}: ${conversation.subject || "(no subject)"}`.slice(0, 160),
      href: `/inbox?view=priority&c=${conversation.id}`,
    })));
  }
}

/** Derived data can be rebuilt at any time, so a failure must not fail sync. */
async function refreshDerivedSafely(...args: Parameters<typeof refreshDerived>): Promise<void> {
  try {
    await refreshDerived(...args);
  } catch (error) {
    console.error("[inbox-sync] derived data failed", error instanceof Error ? error.name : "unknown");
  }
}

/**
 * Names of the owner's labels. Gmail is asked for its list after a full pass,
 * and when a label turns up that isn't known. Outlook's categories are their
 * own names, so those in use are the list.
 */
async function refreshLabels(account: SyncAccount, adapter: EmailProviderAdapter, context: AdapterAccountContext, full: boolean): Promise<void> {
  const [row, used] = await Promise.all([
    prisma.connectedAccount.findUnique({ where: { id: account.id }, select: { labelsJson: true } }),
    prisma.$queryRaw<{ label: string }[]>`SELECT DISTINCT unnest("labels") AS "label" FROM "Conversation" WHERE "connectedAccountId" = ${account.id}`,
  ]);
  if (!row) return;
  const known = parseLabels(row.labelsJson);
  let labels = known;
  if (!adapter.listLabels) labels = used.map(({ label }) => ({ id: label, name: label }));
  else if (full || used.some(({ label }) => !known.some((item) => item.id === label))) labels = await adapter.listLabels(context);
  const next = JSON.stringify([...labels].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500));
  if (next !== row.labelsJson) await prisma.connectedAccount.updateMany({ where: { id: account.id }, data: { labelsJson: next } });
}

/* ─── Runs ────────────────────────────────────────────────────────────────── */

async function removeThreads(account: SyncAccount, externalIds: string[]): Promise<number> {
  if (externalIds.length === 0) return 0;
  const removed = await prisma.conversation.deleteMany({
    where: { connectedAccountId: account.id, externalThreadId: { in: externalIds } },
  });
  return removed.count;
}

/** Threads that lost a message (moved or deleted) and must be read again. */
async function threadsOfMessages(account: SyncAccount, messageIds: string[]): Promise<string[]> {
  if (messageIds.length === 0) return [];
  const rows = await prisma.conversation.findMany({
    where: { connectedAccountId: account.id, messages: { some: { externalMessageId: { in: messageIds } } } },
    select: { externalThreadId: true },
  });
  return rows.map((row) => row.externalThreadId);
}

async function refetch(
  account: SyncAccount,
  adapter: EmailProviderAdapter,
  context: AdapterAccountContext,
  externalIds: string[],
) {
  const results = await mapLimited(externalIds, 3, async (id) => ({ id, thread: await adapter.getThread(context, id) }));
  const ingested = await ingestThreads(account, results.flatMap((item) => (item.thread ? [item.thread] : [])));
  const removed = await removeThreads(account, results.filter((item) => !item.thread).map((item) => item.id));
  return { ingested, removed };
}

export async function runSync(account: SyncAccount, kind: SyncKind): Promise<SyncOutcome> {
  const outcome: SyncOutcome = {
    jobId: null,
    kind,
    status: "succeeded",
    complete: false,
    fetched: 0,
    upserted: 0,
    removed: 0,
    error: null,
  };
  const lease = await acquireLease(account.id);
  if (!lease) return { ...outcome, status: "skipped" };

  const adapter = getAdapter(account.provider);
  const context = accountContext(account);
  const started = Date.now();
  const seen = new Set<string>();
  const changed = new Set<string>();
  const received = new Set<string>();
  const release = { syncLeaseToken: null, syncLeaseUntil: null };

  const job = await prisma.syncJob.create({ data: { connectedAccountId: account.id, kind, status: "running" } });
  outcome.jobId = job.id;

  try {
    const cursors = await readCursors(account.id);
    // A stored page is tagged with the pass it belongs to: F(ull) or I(ncremental).
    const resumable = cursors.page !== null && (kind === "incremental" || cursors.page.startsWith("F"));
    let cursor = resumable ? cursors.page!.slice(1) : kind === "incremental" ? cursors.position : null;
    let full = resumable ? cursors.page!.startsWith("F") : cursor === null;
    let restarted = false;

    for (;;) {
      let batch;
      try {
        batch = await adapter.listThreads(context, cursor);
      } catch (error) {
        if (error instanceof ProviderError && error.code === "cursor-expired" && !restarted) {
          await prisma.syncCursor.deleteMany({ where: { connectedAccountId: account.id } });
          cursor = null;
          full = true;
          restarted = true;
          continue;
        }
        throw error;
      }

      const ingested = await ingestThreads(account, batch.threads);
      batch.threads.forEach((thread) => seen.add(thread.externalId));
      outcome.fetched += batch.threads.length;
      outcome.removed += await removeThreads(account, batch.removedExternalIds);
      ingested.changedIds.forEach((id) => changed.add(id));
      ingested.receivedIds.forEach((id) => received.add(id));

      const moved = (await threadsOfMessages(account, batch.removedMessageExternalIds ?? [])).filter((id) => !seen.has(id));
      if (moved.length > 0) {
        const refreshed = await refetch(account, adapter, context, moved);
        outcome.removed += refreshed.removed;
        refreshed.ingested.changedIds.forEach((id) => changed.add(id));
      }

      if (!batch.hasMore || batch.nextCursor === null) {
        await prisma.$transaction([
          prisma.syncCursor.upsert({
            where: { connectedAccountId_key: { connectedAccountId: account.id, key: POSITION } },
            create: { connectedAccountId: account.id, key: POSITION, value: batch.syncedCursor },
            update: { value: batch.syncedCursor },
          }),
          prisma.syncCursor.deleteMany({ where: { connectedAccountId: account.id, key: PAGE } }),
        ]);
        outcome.complete = true;
        break;
      }
      cursor = batch.nextCursor;
      await writeCursor(account.id, PAGE, `${full ? "F" : "I"}${cursor}`);
      if (Date.now() - started > RUN_BUDGET_MS) break;
      await renewLease(account.id, lease);
    }

    // A full pass lists what exists. Ask about the rest instead of assuming
    // deletion: a thread may simply be older than the sync window.
    if (outcome.complete && full && kind === "reconcile") {
      await renewLease(account.id, lease);
      const unseen = await prisma.conversation.findMany({
        where: { connectedAccountId: account.id, externalThreadId: { notIn: [...seen] } },
        orderBy: { lastMessageAt: "desc" },
        take: VERIFY_LIMIT,
        select: { externalThreadId: true },
      });
      const verified = await refetch(account, adapter, context, unseen.map((row) => row.externalThreadId));
      outcome.removed += verified.removed;
      verified.ingested.changedIds.forEach((id) => changed.add(id));
    }

    outcome.upserted = changed.size;
    await refreshDerivedSafely(account, [...changed], [...received], !full);
    if (full || changed.size > 0) await refreshLabels(account, adapter, context, full).catch(() => undefined); // names only; the next run asks again
    await prisma.$transaction([
      prisma.connectedAccount.updateMany({
        where: { id: account.id, syncLeaseToken: lease },
        data: {
          ...release,
          status: "connected",
          lastSyncError: null,
          syncFailures: 0,
          // More pages waiting: due again immediately. lastSyncAt means "complete".
          nextSyncAt: null,
          ...(outcome.complete ? { lastSyncAt: new Date() } : {}),
        },
      }),
      prisma.syncJob.update({
        where: { id: job.id },
        data: {
          // "partial": the time limit was reached and the next run continues.
          status: outcome.complete ? "succeeded" : "partial",
          fetched: outcome.fetched,
          upserted: outcome.upserted,
          removed: outcome.removed,
          finishedAt: new Date(),
        },
      }),
    ]);
  } catch (error) {
    outcome.status = "failed";
    outcome.upserted = changed.size;
    outcome.error = describeProviderError(error);
    // Pages stored before the failure are kept, so their derived data is due.
    await refreshDerivedSafely(account, [...changed], [], false);
    await recordFailure(account, lease, job.id, error, outcome);
  }

  if (outcome.status === "failed" || outcome.upserted > 0 || outcome.removed > 0) {
    await writeAudit({
      userId: account.userId,
      action: "inbox.sync",
      targetType: "connectedAccount",
      targetId: account.id,
      outcome: outcome.status === "failed" ? "error" : "success",
      metadata: { kind, fetched: outcome.fetched, upserted: outcome.upserted, removed: outcome.removed },
    });
  }
  return outcome;
}

async function recordFailure(
  account: SyncAccount,
  lease: string,
  jobId: string,
  error: unknown,
  outcome: SyncOutcome,
): Promise<void> {
  const provider = error instanceof ProviderError ? error : null;
  if (!provider) console.error("[inbox-sync] run failed", error instanceof Error ? error.name : "unknown");
  try {
    const current = await prisma.connectedAccount.findUnique({
      where: { id: account.id },
      select: { syncFailures: true },
    });
    if (!current) return; // disconnected during the run
    const failures = current.syncFailures + 1;
    const wait = Math.max(provider?.retryAfterMs ?? 0, Math.min(60, 2 ** Math.min(failures, 6)) * 60_000);
    await prisma.$transaction([
      prisma.connectedAccount.updateMany({
        where: { id: account.id, syncLeaseToken: lease },
        data: {
          syncLeaseToken: null,
          syncLeaseUntil: null,
          status: provider?.code === "auth" || provider?.code === "forbidden" ? "needs-reconnect" : "error",
          lastSyncError: outcome.error,
          syncFailures: failures,
          nextSyncAt: new Date(Date.now() + wait),
        },
      }),
      prisma.syncJob.updateMany({
        where: { id: jobId },
        data: {
          status: "failed",
          error: provider?.code ?? "internal",
          fetched: outcome.fetched,
          upserted: outcome.upserted,
          removed: outcome.removed,
          finishedAt: new Date(),
        },
      }),
    ]);
  } catch (writeError) {
    console.error("[inbox-sync] could not record failure", writeError instanceof Error ? writeError.name : "unknown");
  }
}

/** Reads one thread again, e.g. right after sending a reply. */
export async function refreshThread(account: SyncAccount, threadExternalId: string): Promise<string | null> {
  const { ingested } = await refetch(account, getAdapter(account.provider), accountContext(account), [threadExternalId]);
  await refreshDerivedSafely(account, ingested.changedIds, [], false);
  const conversation = await prisma.conversation.findUnique({
    where: {
      connectedAccountId_externalThreadId: { connectedAccountId: account.id, externalThreadId: threadExternalId },
    },
    select: { id: true },
  });
  return conversation?.id ?? null;
}

/**
 * Looks in the mailboxes themselves, for mail older than what was imported.
 * What is found is stored like any other mail, so it can be opened and
 * answered, and our own search finds it from then on.
 */
export async function searchMailboxes(userId: string, text: string, accountId?: string | null): Promise<{ added: number; failed: string | null }> {
  const query = parseSearch(text);
  if (!hasCriteria(query)) return { added: 0, failed: null };
  const accounts = await prisma.connectedAccount.findMany({
    where: { userId, ...(accountId ? { id: accountId } : {}), status: { notIn: ["disconnected", "needs-reconnect"] } },
  });
  let failed: string | null = null;
  const added = await mapLimited(accounts, 2, async (account) => {
    const adapter = getAdapter(account.provider);
    if (!adapter.searchThreads) return 0;
    try {
      const threads = await adapter.searchThreads(accountContext(account), query);
      const { changedIds } = await ingestThreads(account, threads);
      await refreshDerivedSafely(account, changedIds, [], false);
      return changedIds.length;
    } catch (error) {
      failed = `${account.emailAddress}: ${describeProviderError(error)}`;
      return 0;
    }
  });
  return { added: added.reduce((sum, count) => sum + count, 0), failed };
}

/* ─── Scheduling ──────────────────────────────────────────────────────────── */

const STALE_AFTER_MS = 2 * 60_000;
const RECONCILE_AFTER_MS = 24 * 60 * 60_000;

/**
 * Syncs every account that is due: for one user (the open Inbox) or for all
 * users (the scheduler). Accounts in backoff or awaiting a reconnect are
 * left alone.
 */
export async function syncDueAccounts(
  options: { userId?: string; limit?: number; budgetMs?: number } = {},
): Promise<{ ran: number; changed: number; failed: number; pending: boolean }> {
  const now = new Date();
  const accounts = await prisma.connectedAccount.findMany({
    where: {
      ...(options.userId ? { userId: options.userId } : {}),
      status: { in: ["connected", "error", "syncing"] },
      AND: [
        { OR: [{ nextSyncAt: null }, { nextSyncAt: { lte: now } }] },
        { OR: [{ syncLeaseUntil: null }, { syncLeaseUntil: { lt: now } }] },
        {
          OR: [
            { lastSyncAt: null },
            { lastSyncAt: { lt: new Date(now.getTime() - STALE_AFTER_MS) } },
            { syncCursors: { some: { key: PAGE } } },
          ],
        },
      ],
    },
    orderBy: [{ lastSyncAt: { sort: "asc", nulls: "first" } }],
    take: options.limit ?? 10,
    include: {
      syncJobs: {
        where: { kind: { in: ["initial", "reconcile"] }, status: "succeeded" },
        orderBy: { startedAt: "desc" },
        take: 1,
        select: { startedAt: true },
      },
    },
  });

  const summary = { ran: 0, changed: 0, failed: 0, pending: false };
  const deadline = Date.now() + (options.budgetMs ?? 50_000);
  await mapLimited(accounts, 3, async (account) => {
    if (Date.now() > deadline) {
      summary.pending = true;
      return;
    }
    const lastFull = account.syncJobs[0]?.startedAt.getTime() ?? 0;
    const kind: SyncKind = !account.lastSyncAt
      ? "initial"
      : Date.now() - lastFull > RECONCILE_AFTER_MS
        ? "reconcile"
        : "incremental";
    const outcome = await runSync(account, kind);
    if (outcome.status === "skipped") return;
    summary.ran += 1;
    summary.changed += outcome.upserted + outcome.removed;
    if (outcome.status === "failed") summary.failed += 1;
    else if (!outcome.complete) summary.pending = true;
  });
  return summary;
}
