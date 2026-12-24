import { NextResponse } from "next/server";
import type { AiFailure } from "@/lib/server/inbox/ai/service";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser, type SessionUser } from "@/lib/server/session";

const STATUS: Record<AiFailure["code"], number> = { "not-found": 404, "budget-exceeded": 429, unavailable: 503 };

/** Shared session check, rate limit and error mapping of the Inbox AI routes. */
export async function aiRoute(
  request: Request,
  limit: { key: string; perMinute: number },
  run: (user: SessionUser) => Promise<{ ok: true } | AiFailure | null>,
) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Your session expired. Sign in again." }, { status: 401 });
  const usage = rateLimit(`${limit.key}:${user.id}`, limit.perMinute, 60_000);
  if (!usage.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many AI requests at once. Try again in a moment." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(usage.retryAfterMs / 1000)) } },
    );
  }
  try {
    const result = await run(user);
    if (!result) return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
    return NextResponse.json(result, { status: result.ok ? 200 : STATUS[result.code] });
  } catch (error) {
    if (request.signal.aborted) return new NextResponse(null, { status: 499 });
    console.error("[inbox-ai] request failed", error instanceof Error ? error.name : "unknown");
    return NextResponse.json({ ok: false, message: "Something went wrong. Try again." }, { status: 500 });
  }
}
