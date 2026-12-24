import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { AI_STATE_MESSAGE, aiState } from "@/lib/server/ai/gateway";
import { generateRelationshipBriefing } from "@/lib/server/ai/module-intel";

/**
 * POST /api/ai/people/brief — grounded relationship briefing for one of the
 * user's own contacts (authorized by ownership, like the People module).
 */
const schema = z.object({ contactId: z.string().min(1) });

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const limit = rateLimit(`ai-people:${user.id}`, 10, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests — try again shortly." }, { status: 429 });
  }
  const state = await aiState();
  if (state !== "ready") {
    return NextResponse.json(
      { ok: false, code: "ai-unavailable", message: AI_STATE_MESSAGE[state] },
      { status: 503 },
    );
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
  const result = await generateRelationshipBriefing(
    { id: user.id, email: user.email, name: user.name },
    parsed.data.contactId,
  );
  if (result.error === "not-found") {
    return NextResponse.json({ ok: false, message: "Contact not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true, briefing: result.briefing, citations: result.citations, message: result.message });
}
