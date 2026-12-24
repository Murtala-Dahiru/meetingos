import { NextResponse } from "next/server";
import { z } from "zod";
import { holdSlot, releaseHold } from "@/lib/server/booking/holds";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";

/** Keeps a time for a few minutes while a guest fills in the form. */

const holdKey = z.string().regex(/^[A-Za-z0-9-]{16,64}$/);
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("hold"),
    holdKey,
    meetingTypeSlug: z.string().min(1).max(80),
    slotStartUtc: z.string().datetime(),
    slotEndUtc: z.string().datetime(),
    code: z.string().max(60).optional(),
  }),
  z.object({ action: z.literal("release"), holdKey }),
]);

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  const source = clientIp(request);
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, message: "Invalid request." }, 400);
  const input = parsed.data;
  if (input.action === "release") {
    if (!rateLimit(`book-release:${source}`, 60, 10 * 60_000).allowed) return reply({ ok: false, message: "Too many requests." }, 429);
    await releaseHold(input.holdKey);
    return reply({ ok: true });
  }
  // Too many holds only means going on without one, so nobody is stopped from booking.
  // With a wrong code this says so, which counts against the same limit as asking for times.
  if (!rateLimit(`book-hold:${source}`, 20, 10 * 60_000).allowed || !(await sharedRateLimit(`book-hold:${source}`, 40, 60 * 60_000))) return reply({ ok: true, heldUntil: null });
  if (input.code !== undefined && !(await sharedRateLimit(`book-code:${source}:${slug}`, 15, 15 * 60_000))) return reply({ ok: true, heldUntil: null });
  const { action: _action, ...hold } = input;
  const result = await holdSlot(slug, { ...hold, source });
  if (!result.ok) return reply({ ok: false, code: result.code, message: result.message }, result.code === "conflict" ? 409 : result.code === "not-found" ? 404 : result.code === "code" ? 403 : 400);
  return reply({ ok: true, ...result.data });
}
