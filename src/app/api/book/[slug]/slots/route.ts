import { NextResponse } from "next/server";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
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
    return NextResponse.json({ ok: false, message: "Too many requests — try again shortly." }, { status: 429 });
  }

  const url = new URL(request.url);
  const type = url.searchParams.get("type");
  if (!type) {
    return NextResponse.json({ ok: false, message: "Missing meeting type." }, { status: 400 });
  }

  const result = await getBookingSlots(slug, type, 14);
  if (!result.ok) {
    return NextResponse.json({ ok: false, message: result.message }, { status: 404 });
  }
  return NextResponse.json({ ok: true, ...result.data });
}
