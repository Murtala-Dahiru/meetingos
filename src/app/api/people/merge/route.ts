import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { findDuplicateSuggestions, listMergeHistory } from "@/lib/server/people/duplicates";

/**
 * Duplicate detection + merge preview/execute/revert + history. Merging is
 * always manual and confirmed; every merge is snapshotted and reversible.
 */

const mergeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), survivorId: z.string(), mergedId: z.string() }),
  z.object({ action: z.literal("execute"), survivorId: z.string(), mergedId: z.string() }),
  z.object({ action: z.literal("revert"), mergeRecordId: z.string() }),
]);

export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const [suggestions, history] = await Promise.all([
    findDuplicateSuggestions(user.id),
    listMergeHistory(user.id),
  ]);
  return NextResponse.json({ ok: true, suggestions, history });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-merge:${user.id}`, 20, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });

  const parsed = mergeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });

  if (parsed.data.action === "revert") {
    const { revertMerge } = await import("@/lib/server/people/duplicates");
    const result = await revertMerge(user.id, parsed.data.mergeRecordId);
    if (!result.ok) return NextResponse.json(result, { status: result.code === "not-found" ? 404 : 400 });
    return NextResponse.json({ ok: true });
  }

  const { survivorId, mergedId } = parsed.data;
  // Both contacts must belong to the user.
  const contacts = await prisma.contact.findMany({
    where: { id: { in: [survivorId, mergedId] }, userId: user.id },
    select: { id: true },
  });
  if (contacts.length !== 2) return NextResponse.json({ ok: false, message: "Contacts not found." }, { status: 404 });

  if (parsed.data.action === "preview") {
    const { previewMerge } = await import("@/lib/server/people/duplicates");
    const preview = await previewMerge(user.id, survivorId, mergedId);
    if (!preview) return NextResponse.json({ ok: false, message: "Preview unavailable." }, { status: 400 });
    return NextResponse.json({ ok: true, preview });
  }

  const { executeMerge } = await import("@/lib/server/people/duplicates");
  const result = await executeMerge(user.id, survivorId, mergedId);
  if (!result.ok) return NextResponse.json(result, { status: result.code === "not-found" ? 404 : 400 });
  return NextResponse.json({ ok: true, mergeRecordId: result.mergeRecordId });
}
