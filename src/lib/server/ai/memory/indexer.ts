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

/** Upsert one doc (preserving user "excluded" status). */
async function upsertDoc(ownerId: string, doc: SourceDoc, result: IndexResult): Promise<void> {
  const existing = await prisma.aiMemoryDoc.findUnique({
    where: { ownerId_sourceType_sourceId: { ownerId, sourceType: doc.sourceType, sourceId: doc.sourceId } },
    select: { id: true, status: true, contentHash: true },
  });
  if (existing?.status === "excluded") {
    result.skippedExcluded++;
    return;
  }
  if (existing && existing.contentHash === doc.contentHash) {
    result.unchanged++;
    // Still refresh indexedAt so staleness detection stays honest.
    await prisma.aiMemoryDoc.update({
      where: { id: existing.id },
      data: { indexedAt: new Date(), sourceUpdatedAt: doc.sourceUpdatedAt, status: "ok" },
    });
    return;
  }
  await prisma.aiMemoryDoc.upsert({
    where: { ownerId_sourceType_sourceId: { ownerId, sourceType: doc.sourceType, sourceId: doc.sourceId } },
    create: {
      ownerId,
      sourceType: doc.sourceType,
      sourceId: doc.sourceId,
      meetingRecordId: doc.meetingRecordId,
      title: doc.title,
      excerpt: doc.excerpt,
      searchText: doc.searchText,
      metaJson: JSON.stringify(doc.meta),
      contentHash: doc.contentHash,
      status: "ok",
      sourceUpdatedAt: doc.sourceUpdatedAt,
      indexedAt: new Date(),
    },
    update: {
      meetingRecordId: doc.meetingRecordId,
      title: doc.title,
      excerpt: doc.excerpt,
      searchText: doc.searchText,
      metaJson: JSON.stringify(doc.meta),
      contentHash: doc.contentHash,
      status: "ok",
      sourceUpdatedAt: doc.sourceUpdatedAt,
      indexedAt: new Date(),
    },
  });
  result.indexed++;
}

/** Remove rows whose source disappeared (deletion sync), per source type. */
async function deleteOrphans(ownerId: string, docs: SourceDoc[], result: IndexResult): Promise<void> {
  const byType = new Map<string, Set<string>>();
  for (const d of docs) {
    if (!byType.has(d.sourceType)) byType.set(d.sourceType, new Set());
    byType.get(d.sourceType)!.add(d.sourceId);
  }
  const existing = await prisma.aiMemoryDoc.findMany({
    where: { ownerId },
    select: { id: true, sourceType: true, sourceId: true, status: true },
  });
  const orphans = existing.filter(
    (row) => !byType.get(row.sourceType)?.has(row.sourceId),
  );
  for (const row of orphans) {
    // "excluded" rows are user decisions, not enumeration state. If the source
    // itself is gone the exclusion is moot — delete it too.
    await prisma.aiMemoryDoc.delete({ where: { id: row.id } }).catch(() => {});
    result.deleted++;
  }
}

export async function reindexUser(user: { id: string; email: string }): Promise<IndexResult> {
  const result: IndexResult = { indexed: 0, unchanged: 0, deleted: 0, skippedExcluded: 0 };
  const docs = await enumerateUserSources(user);
  for (const doc of docs) {
    await upsertDoc(user.id, doc, result);
  }
  await deleteOrphans(user.id, docs, result);
  return result;
}

export async function reindexMeetingForUser(
  user: { id: string; email: string },
  meetingRecordId: string,
): Promise<IndexResult> {
  const result: IndexResult = { indexed: 0, unchanged: 0, deleted: 0, skippedExcluded: 0 };
  const docs = await enumerateMeetingSourcesForUser(user, meetingRecordId);
  for (const doc of docs) {
    await upsertDoc(user.id, doc, result);
  }
  // Deletion sync scoped to this meeting's docs (other sources untouched).
  const existing = await prisma.aiMemoryDoc.findMany({
    where: { ownerId: user.id, meetingRecordId },
    select: { id: true, sourceType: true, sourceId: true },
  });
  const live = new Set(docs.map((d) => `${d.sourceType}:${d.sourceId}`));
  for (const row of existing) {
    if (!live.has(`${row.sourceType}:${row.sourceId}`)) {
      await prisma.aiMemoryDoc.delete({ where: { id: row.id } }).catch(() => {});
      result.deleted++;
    }
  }
  return result;
}

/* ─── Durable job queue ────────────────────────────────────────────────────── */

const MAX_ATTEMPTS = 3;

/** Enqueue an indexing job (deduped: one pending job per owner+kind+param). */
export async function enqueueIndexJob(
  ownerId: string,
  kind: "incremental" | "full" | "meeting",
  paramId?: string,
): Promise<void> {
  const pending = await prisma.aiIndexJob.findFirst({
    where: { ownerId, kind, paramId: paramId ?? null, status: { in: ["pending", "running"] } },
  });
  if (pending) return;
  await prisma.aiIndexJob.create({ data: { ownerId, kind, paramId: paramId ?? null } });
}

/** Drain up to `limit` jobs for a user (or any user when userId is null). */
export async function drainIndexJobs(limit: number, userId?: string): Promise<{ processed: number; failed: number }> {
  let processed = 0;
  let failed = 0;

  for (let i = 0; i < limit; i++) {
    const job = await prisma.aiIndexJob.findFirst({
      where: { status: "pending", ...(userId ? { ownerId: userId } : {}) },
      orderBy: { createdAt: "asc" },
    });
    if (!job) break;

    await prisma.aiIndexJob.update({ where: { id: job.id }, data: { status: "running" } });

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
