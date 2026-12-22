import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { aiAvailable } from "@/lib/server/ai/gateway";
import { collectDailyFacts, generateDailyBriefing } from "@/lib/server/ai/module-intel";

/**
 * /api/ai/briefing — Home daily briefing.
 *   GET  → deterministic facts only (fast, no model)
 *   POST → facts + AI-generated briefing paragraph (grounded, budgeted)
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const facts = await collectDailyFacts({ id: user.id, email: user.email, name: user.name });
  return NextResponse.json({ ok: true, facts });
}

export async function POST() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const limit = rateLimit(`ai-briefing:${user.id}`, 6, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests — try again shortly." }, { status: 429 });
  }
  if (!(await aiAvailable())) {
    return NextResponse.json(
      { ok: false, code: "ai-unavailable", message: "The AI provider is not configured on this server." },
      { status: 503 },
    );
  }
  const result = await generateDailyBriefing({ id: user.id, email: user.email, name: user.name });
  return NextResponse.json({ ok: true, briefing: result.briefing, facts: result.facts, message: result.message });
}
