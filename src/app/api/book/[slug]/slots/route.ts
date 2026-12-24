import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";
import { getBookingSlots } from "@/lib/server/booking/service";

/**
 * Public slot grid for a booking page. Rate limited; exposes only the
 * organizer's offered times — no event titles, attendees, or calendar data.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const ip = clientIp(request);
  const limit = rateLimit(`book-slots:${ip}:${slug}`, 60, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests. Try again shortly." }, { status: 429 });
  }

  const url = new URL(request.url);
  const type = url.searchParams.get("type");
  if (!type) {
    return NextResponse.json({ ok: false, message: "Missing meeting type." }, { status: 400 });
  }

  // The organizer's own booking window decides how far this reaches.
  const result = await getBookingSlots(slug, type, 120);
  if (!result.ok) {
    return NextResponse.json({ ok: false, message: result.message }, { status: 404 });
  }
  return NextResponse.json({ ok: true, ...result.data }, { headers: { "Cache-Control": "no-store" } });
}

const codeSchema = z.object({ type: z.string().min(1).max(80), code: z.string().min(1).max(60) });

/** Links that need a code. It travels in the body so it stays out of logs. */
export async function POST(request: Request, context: { params: Promise<{ slug: string }> }) {
  const { slug } = await context.params;
  if (!(await sharedRateLimit(`book-code:${clientIp(request)}:${slug}`, 15, 15 * 60_000))) {
    return NextResponse.json({ ok: false, message: "Too many attempts. Try again in a few minutes." }, { status: 429 });
  }
  const parsed = codeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Enter the code from your host." }, { status: 400 });
  const result = await getBookingSlots(slug, parsed.data.type, 120, { code: parsed.data.code });
  if (!result.ok) return NextResponse.json({ ok: false, code: result.code, message: result.message }, { status: result.code === "code" ? 403 : 404 });
  return NextResponse.json({ ok: true, ...result.data }, { headers: { "Cache-Control": "no-store" } });
}
