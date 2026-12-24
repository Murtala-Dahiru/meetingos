/**
 * Memory indexer — applies enumerated SourceDocs to AiMemoryDoc rows.
 *
 * Idempotent by construction: upserts keyed on (ownerId, sourceType, sourceId)
 * with a content hash, so re-running a job never duplicates rows. Deletion
 * sync compares the enumeration against existing rows and removes orphans —
 * except rows the user explicitly excluded (`status = "excluded"`), which are
 * user-controlled and survive reindexing (their content is simply never
 * updated and never retrievable while excluded).
 */

import { prisma } from "@/lib/server/db";
import {
  enumerateUserSources,
  enumerateMeetingSourcesForUser,
  type SourceDoc,
} from "./sources";

export interface IndexResult {
  indexed: number;
  unchanged: number;
  deleted: number;
  skippedExcluded: number;
}

const rowOf = (doc: SourceDoc) => ({
  meetingRecordId: doc.meetingRecordId,
  title: doc.title,
  excerpt: doc.excerpt,
  searchText: doc.searchText,
  metaJson: JSON.stringify(doc.meta),
  contentHash: doc.contentHash,
  status: "ok",
  sourceUpdatedAt: doc.sourceUpdatedAt,
});

/**
 * Brings the rows `where` selects in line with `docs`, reading them once and
 * writing only what differs. "excluded" rows are the person's decision: they
 * stay as they are until their source is gone, which makes them moot.
 */
async function applyDocs(ownerId: string, where: { meetingRecordId?: string }, docs: SourceDoc[]): Promise<IndexResult> {
  const now = new Date();
  const keyOf = (row: { sourceType: string; sourceId: string }) => `${row.sourceType}:${row.sourceId}`;
  const wanted = new Map(docs.map((doc) => [keyOf(doc), doc]));
  const known = await prisma.aiMemoryDoc.findMany({ where: { ownerId, ...where }, select: { id: true, sourceType: true, sourceId: true, status: true, contentHash: true } });
  const existing = new Map(known.map((row) => [keyOf(row), row]));

  const orphans = known.filter((row) => !wanted.has(keyOf(row)));
  const fresh = [...wanted].filter(([key]) => !existing.has(key)).map(([, doc]) => doc);
  const excluded = known.filter((row) => row.status === "excluded" && wanted.has(keyOf(row)));
  const changed = known.filter((row) => row.status !== "excluded" && wanted.has(keyOf(row)) && wanted.get(keyOf(row))!.contentHash !== row.contentHash);

  await prisma.aiMemoryDoc.deleteMany({ where: { ownerId, id: { in: orphans.map((row) => row.id) } } });
  // Somebody else's run may have made the same rows meanwhile.
  if (fresh.length > 0) await prisma.aiMemoryDoc.createMany({ data: fresh.map((doc) => ({ ownerId, sourceType: doc.sourceType, sourceId: doc.sourceId, ...rowOf(doc), indexedAt: now })), skipDuplicates: true });
  for (const row of changed) await prisma.aiMemoryDoc.updateMany({ where: { id: row.id, status: { not: "excluded" } }, data: { ...rowOf(wanted.get(keyOf(row))!), indexedAt: now } });
  // Says when they were last looked at, so that a stale index shows.
  await prisma.aiMemoryDoc.updateMany({ where: { ownerId, ...where, status: "ok", indexedAt: { lt: now } }, data: { indexedAt: now } });

  const written = fresh.length + changed.length;
  return { indexed: written, unchanged: wanted.size - written - excluded.length, deleted: orphans.length, skippedExcluded: excluded.length };
}

export async function reindexUser(user: { id: string; email: string }): Promise<IndexResult> {
  return applyDocs(user.id, {}, await enumerateUserSources(user));
}

export async function reindexMeetingForUser(user: { id: string; email: string }, meetingRecordId: string): Promise<IndexResult> {
  return applyDocs(user.id, { meetingRecordId }, await enumerateMeetingSourcesForUser(user, meetingRecordId));
}

/* ─── Durable job queue ────────────────────────────────────────────────────── */

const MAX_ATTEMPTS = 3;
/** A run takes seconds. One that began this long ago belonged to a server that stopped. */
const ABANDONED_MS = 10 * 60_000;

/** Enqueue an indexing job (deduped: one pending job per owner+kind+param). */
export async function enqueueIndexJob(
  ownerId: string,
  kind: "incremental" | "full" | "meeting",
  paramId?: string,
): Promise<void> {
  const pending = await prisma.aiIndexJob.findFirst({
    where: { ownerId, kind, paramId: paramId ?? null, OR: [{ status: "pending" }, { status: "running", updatedAt: { gte: new Date(Date.now() - ABANDONED_MS) } }] },
  });
  if (pending) return;
  await prisma.aiIndexJob.create({ data: { ownerId, kind, paramId: paramId ?? null } });
}

/** Drain up to `limit` jobs for a user (or any user when userId is null). */
export async function drainIndexJobs(limit: number, userId?: string): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;

  // Without this, one crash would keep somebody's memory from ever being updated again.
  await prisma.aiIndexJob.updateMany({
    where: { status: "running", updatedAt: { lt: new Date(Date.now() - ABANDONED_MS) }, ...(userId ? { ownerId: userId } : {}) },
    data: { status: "pending" },
  });

  for (let i = 0; i < limit; i++) {
    const job = await prisma.aiIndexJob.findFirst({
      where: { status: "pending", ...(userId ? { ownerId: userId } : {}) },
      orderBy: { createdAt: "asc" },
    });
    if (!job) break;

    // Two requests may have picked the same job; only one gets it.
    const claimed = await prisma.aiIndexJob.updateMany({ where: { id: job.id, status: "pending" }, data: { status: "running" } });
    if (claimed.count === 0) continue;

    try {
      const owner = await prisma.user.findUnique({ where: { id: job.ownerId } });
      if (!owner) throw new Error("Owner account no longer exists");

      if (job.kind === "meeting" && job.paramId) {
        await reindexMeetingForUser({ id: owner.id, email: owner.email }, job.paramId);
      } else {
        await reindexUser({ id: owner.id, email: owner.email });
      }
      await prisma.aiIndexJob.update({ where: { id: job.id }, data: { status: "done", lastError: "" } });
      processed++;
    } catch (error) {
      const attempts = job.attempts + 1;
      const message = error instanceof Error ? error.message : String(error);
      const giveUp = attempts >= MAX_ATTEMPTS;
      await prisma.aiIndexJob.update({
        where: { id: job.id },
        data: { status: giveUp ? "failed" : "pending", attempts, lastError: message.slice(0, 500) },
      });
      if (giveUp) failed++;
    }
  }
  return { processed, failed };
}

/** Index freshness summary for the Connected Memory screen. */
export async function memoryStatus(userId: string) {
  const [counts, latest, jobs] = await Promise.all([
    prisma.aiMemoryDoc.groupBy({
      by: ["sourceType"],
      where: { ownerId: userId, status: "ok" },
      _count: { _all: true },
    }),
    prisma.aiMemoryDoc.findFirst({ where: { ownerId: userId }, orderBy: { indexedAt: "desc" } }),
    prisma.aiIndexJob.count({ where: { ownerId: userId, status: { in: ["pending", "running"] } } }),
  ]);
  const failed = await prisma.aiIndexJob.findMany({
    where: { ownerId: userId, status: "failed" },
    orderBy: { updatedAt: "desc" },
    take: 3,
  });
  return {
    bySource: Object.fromEntries(counts.map((c) => [c.sourceType, c._count._all])),
    total: counts.reduce((sum, c) => sum + c._count._all, 0),
    lastIndexedAt: latest?.indexedAt ?? null,
    pendingJobs: jobs,
    failedJobs: failed.map((j) => ({ kind: j.kind, paramId: j.paramId, error: j.lastError, updatedAt: j.updatedAt })),
  };
}
