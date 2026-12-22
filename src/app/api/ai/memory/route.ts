import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";
import { drainIndexJobs, enqueueIndexJob, memoryStatus } from "@/lib/server/ai/memory/indexer";
import { aiAvailable } from "@/lib/server/ai/gateway";

/**
 * /api/ai/memory — Connected Memory status & controls.
 *   GET  → index status (counts per source, freshness, pending/failed jobs)
 *   POST → { action: "reindex" | "exclude" | "include" | "wipe", … }
 *          exclude/include flip a source's memory participation;
 *          wipe deletes every indexed doc for the user (data deletion).
 */

const postSchema = z.object({
  action: z.enum(["reindex", "exclude", "include", "wipe"]),
  sourceType: z.string().optional(),
  sourceId: z.string().optional(),
});

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const prefs = await prisma.aiPreference.findUnique({ where: { userId: user.id } });
  if (prefs && !prefs.memoryEnabled) {
    return NextResponse.json({
      ok: true,
      status: { total: 0, bySource: {}, lastIndexedAt: null, pendingJobs: 0, failedJobs: [] },
      memoryEnabled: false,
      providerAvailable: await aiAvailable(),
    });
  }
  const status = await memoryStatus(user.id);
  return NextResponse.json({ ok: true, status, memoryEnabled: true, providerAvailable: await aiAvailable() });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const parsed = postSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
  const { action, sourceType, sourceId } = parsed.data;

  if (action === "reindex") {
    const prefs = await prisma.aiPreference.findUnique({ where: { userId: user.id }, select: { memoryEnabled: true } });
    if (prefs && !prefs.memoryEnabled) {
      return NextResponse.json({ ok: false, message: "Memory is disabled — enable it first." }, { status: 400 });
    }
    await enqueueIndexJob(user.id, "full");
    const { processed, failed } = await drainIndexJobs(1, user.id);
    const status = await memoryStatus(user.id);
    await prisma.aiActivity.create({
      data: {
        userId: user.id,
        feature: "memory",
        action: "reindex",
        detailJson: JSON.stringify({ processed, failed }),
      },
    }).catch(() => {});
    return NextResponse.json({ ok: true, status });
  }

  if (action === "exclude" || action === "include") {
    if (!sourceType || !sourceId) {
      return NextResponse.json({ ok: false, message: "sourceType and sourceId are required." }, { status: 400 });
    }
    const doc = await prisma.aiMemoryDoc.findUnique({
      where: { ownerId_sourceType_sourceId: { ownerId: user.id, sourceType, sourceId } },
    });
    if (!doc) {
      return NextResponse.json({ ok: false, message: "Source not in memory." }, { status: 404 });
    }
    await prisma.aiMemoryDoc.update({
      where: { id: doc.id },
      data: { status: action === "exclude" ? "excluded" : "ok" },
    });
    await prisma.aiActivity.create({
      data: {
        userId: user.id,
        feature: "memory",
        action: action === "exclude" ? "exclude-source" : "include-source",
        detailJson: JSON.stringify({ sourceType, sourceId, title: doc.title }),
      },
    }).catch(() => {});
    return NextResponse.json({ ok: true });
  }

  // wipe — delete every indexed doc + jobs for this user (data deletion).
  await prisma.aiMemoryDoc.deleteMany({ where: { ownerId: user.id } });
  await prisma.aiIndexJob.deleteMany({ where: { ownerId: user.id } });
  await prisma.aiActivity.create({
    data: { userId: user.id, feature: "memory", action: "wipe", detailJson: "{}" },
  }).catch(() => {});
  return NextResponse.json({ ok: true, status: await memoryStatus(user.id) });
}
