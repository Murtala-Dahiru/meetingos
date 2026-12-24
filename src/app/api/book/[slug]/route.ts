import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";
import { bookSlot } from "@/lib/server/booking/service";
import { writeAudit } from "@/lib/server/audit";

/**
 * Public booking confirmation. Rate limited per IP with a tight window and
 * simple bot guard (all fields must be well-formed); availability is
 * revalidated transactionally inside bookSlot.
 */

const bookingSchema = z.object({
  meetingTypeSlug: z.string().min(1).max(80),
  slotStartUtc: z.string().datetime(),
  slotEndUtc: z.string().datetime(),
  guestName: z.string().min(1).max(120),
  guestEmail: z.string().email().max(200),
  guestTimeZone: z.string().min(1).max(60),
  answers: z
    .array(z.object({ questionId: z.string().min(1).max(60), answer: z.string().max(2000) }))
    .max(10)
    .default([]),
  code: z.string().max(60).optional(),
  /** Made by the page for one attempt to book; repeating it books once. */
  idempotencyKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/).optional(),
  holdKey: z.string().regex(/^[A-Za-z0-9-]{16,64}$/).optional(),
  // Bot guard: a hidden field that people leave empty. Its name must be one
  // no browser fills in by itself, or real guests would be refused.
  trap: z.string().max(200).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const ip = clientIp(request);
  const burst = rateLimit(`book-post:${ip}:${slug}`, 5, 10 * 60_000);
  if (!burst.allowed || !(await sharedRateLimit(`book-post:${ip}`, 20, 60 * 60_000))) {
    return NextResponse.json(
      { ok: false, message: "Too many booking attempts. Please wait a few minutes." },
      { status: 429 },
    );
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid request body." }, { status: 400 });
  }
  const parsed = bookingSchema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, message: parsed.error.issues[0]?.message ?? "Please check your details." },
      { status: 400 },
    );
  }
  if (parsed.data.trap) {
    await writeAudit({ action: "calendar.booking.bot-blocked", outcome: "denied", metadata: { slug } });
    return NextResponse.json({ ok: false, message: "Booking rejected." }, { status: 400 });
  }

  const result = await bookSlot(slug, {
    meetingTypeSlug: parsed.data.meetingTypeSlug,
    slotStartUtc: parsed.data.slotStartUtc,
    slotEndUtc: parsed.data.slotEndUtc,
    guestName: parsed.data.guestName,
    guestEmail: parsed.data.guestEmail,
    guestTimeZone: parsed.data.guestTimeZone,
    answers: parsed.data.answers,
    code: parsed.data.code,
    idempotencyKey: parsed.data.idempotencyKey,
    holdKey: parsed.data.holdKey,
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, code: result.code, message: result.message }, { status: result.code === "invalid" ? 400 : result.code === "not-found" ? 404 : result.code === "code" ? 403 : 409 });
  }
  // The booking's own id stays inside; the guest's key to it is the manage link.
  const { bookingId: _bookingId, ...confirmation } = result.data;
  return NextResponse.json({ ok: true, ...confirmation }, { headers: { "Cache-Control": "no-store" } });
}
