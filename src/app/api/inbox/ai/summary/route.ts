import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { getOrCreateSummary } from "@/lib/server/inbox/ai/service";
import { AI_SUMMARY_KINDS, type AiSummaryKind } from "@/lib/inbox/model";

const bodySchema = z.object({
  conversationId: z.string().min(1),
  kind: z.string().refine((value) => (AI_SUMMARY_KINDS as readonly string[]).includes(value), "Unknown summary kind"),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in to use AI features." }, { status: 401 });
  }
  const limit = rateLimit(`ai-summary:${user.id}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, message: "Slow down a moment — too many AI requests." },
      { status: 429 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  const result = await getOrCreateSummary(
    user.id,
    parsed.data.conversationId,
    parsed.data.kind as AiSummaryKind,
  );
  if (!result.ok) {
    return NextResponse.json(result, { status: result.code === "not-found" ? 404 : 429 });
  }
  return NextResponse.json(result);
}
