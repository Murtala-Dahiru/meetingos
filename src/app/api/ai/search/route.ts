import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { hybridSearch, parseTemporalHints } from "@/lib/server/ai/memory/retrieval";
import { ensureMemoryFresh, memoryEnabledFor } from "@/lib/server/ai/rag";
import { prisma } from "@/lib/server/db";
import type { MemorySourceType } from "@/lib/server/ai/memory/sources";

/**
 * POST /api/ai/search — intelligent hybrid search over Connected Memory.
 * Filters: source types, date range (or natural phrase parsed from the query),
 * meeting scope. Every hit is permission re-checked; links are app routes.
 */

const SOURCE_TYPES = [
  "meeting", "agenda-item", "decision", "action", "note", "document",
  "transcript", "message", "event", "contact", "poll", "question", "parking", "outcome",
] as const;

const bodySchema = z.object({
  query: z.string().min(1).max(400),
  sourceTypes: z.array(z.enum(SOURCE_TYPES)).max(14).optional(),
  meetingRecordId: z.string().optional(),
  dateFrom: z.string().datetime().optional(),
  dateTo: z.string().datetime().optional(),
  limit: z.number().int().min(1).max(30).optional(),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in to search your memory." }, { status: 401 });
  }
  const limit = rateLimit(`ai-search:${user.id}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many searches — try again shortly." }, { status: 429 });
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid search request." }, { status: 400 });
  }

  // Parsed temporal phrase ("next week") when no explicit range was given.
  let dateFrom = parsed.data.dateFrom ? new Date(parsed.data.dateFrom) : undefined;
  let dateTo = parsed.data.dateTo ? new Date(parsed.data.dateTo) : undefined;
  let temporalLabel: string | null = null;
  if (!dateFrom && !dateTo) {
    const prefs = await prisma.schedulingPreference.findUnique({ where: { userId: user.id } });
    const hint = parseTemporalHints(parsed.data.query, prefs?.timeZone ?? "UTC");
    if (hint) {
      dateFrom = hint.from;
      dateTo = hint.to;
      temporalLabel = hint.label;
    }
  }

  if (await memoryEnabledFor(user.id)) {
    await ensureMemoryFresh(user.id).catch(() => {});
  }
  const memoryOn = await memoryEnabledFor(user.id);
  if (memoryOn) {
    await ensureMemoryFresh(user.id).catch(() => {});
  }
  const started = Date.now();
  const hits = memoryOn
    ? await hybridSearch(
        { id: user.id, email: user.email, name: user.name },
        {
          query: parsed.data.query,
          sourceTypes: parsed.data.sourceTypes as MemorySourceType[] | undefined,
          meetingRecordId: parsed.data.meetingRecordId,
          dateFrom,
          dateTo,
          limit: parsed.data.limit ?? 12,
        },
      )
    : [];
  const durationMs = Date.now() - started;

  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "search",
      action: "search",
      detailJson: JSON.stringify({
        query: parsed.data.query.slice(0, 200),
        resultCount: hits.length,
        durationMs,
        temporalLabel,
      }),
    },
  }).catch(() => {});

  return NextResponse.json({
    ok: true,
    hits: hits.map((h) => ({
      sourceType: h.sourceType,
      sourceId: h.sourceId,
      meetingRecordId: h.meetingRecordId,
      title: h.title,
      excerpt: h.excerpt,
      dateIso: h.dateIso,
      via: h.via,
      url: h.url,
      meta: h.meta,
    })),
    temporalLabel,
    durationMs,
  });
}
