import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { draftReply, type ReplyMode } from "@/lib/server/inbox/ai/service";

const MODES = [
  "draft",
  "follow-up",
  "meeting-invite",
  "professional",
  "friendly",
  "concise",
  "shorten",
  "expand",
] as const;

const bodySchema = z.object({
  conversationId: z.string().min(1),
  mode: z.enum(MODES),
  draftText: z.string().max(8000).optional(),
  instruction: z.string().max(600).optional(),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in to use AI features." }, { status: 401 });
  }
  const limit = rateLimit(`ai-reply:${user.id}`, 20, 60_000);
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

  const result = await draftReply(user.id, {
    conversationId: parsed.data.conversationId,
    mode: parsed.data.mode as ReplyMode,
    draftText: parsed.data.draftText,
    instruction: parsed.data.instruction,
  });
  if (!result.ok) {
    return NextResponse.json(result, { status: result.code === "not-found" ? 404 : 429 });
  }
  return NextResponse.json(result);
}
