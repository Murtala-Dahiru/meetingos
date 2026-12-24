import { NextResponse } from "next/server";
import { aiAvailable } from "@/lib/server/ai/gateway";
import { viewerOf } from "@/lib/server/home";
import { writeBriefing } from "@/lib/server/home/briefing";
import { rateLimit } from "@/lib/server/rate-limit";
import { getTenantContext } from "@/lib/server/tenant";

/** POST /api/ai/briefing: today in a paragraph, written from what Home shows. */
export async function POST(request: Request) {
  const tenant = await getTenantContext();
  if (!tenant) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`ai-briefing:${tenant.user.id}`, 6, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests. Try again in a minute." }, { status: 429 });
  if (!(await aiAvailable())) {
    return NextResponse.json({ ok: false, code: "ai-unavailable", message: "Written briefings need an AI provider, which isn’t set up on this server." }, { status: 503 });
  }
  // The page says how it writes the hours, so both say it the same way.
  const hour12 = new URL(request.url).searchParams.get("hours") !== "24";
  try {
    return NextResponse.json({ ok: true, ...(await writeBriefing(viewerOf(tenant), hour12)) });
  } catch (error) {
    console.error("[home] briefing", error);
    return NextResponse.json({ ok: false, message: "The briefing couldn’t be written right now. Everything it would say is on this page." }, { status: 502 });
  }
}
