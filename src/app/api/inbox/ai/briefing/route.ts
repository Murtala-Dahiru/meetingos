import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { getOrCreateBriefing } from "@/lib/server/inbox/ai/service";

export async function POST() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in to use AI features." }, { status: 401 });
  }
  const limit = rateLimit(`ai-briefing:${user.id}`, 6, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, message: "The briefing refreshes on its own — try again in a minute." },
      { status: 429 },
    );
  }

  const result = await getOrCreateBriefing(user.id);
  if (!result.ok) {
    return NextResponse.json(result, { status: result.code === "not-found" ? 404 : 429 });
  }
  return NextResponse.json(result);
}
