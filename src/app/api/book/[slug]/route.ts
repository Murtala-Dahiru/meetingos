import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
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
  // Bot guard: a hidden honeypot field that humans leave empty.
  company: z.string().max(0).optional(),
});

export async function POST(
  request: Request,
  context: { params: Promise<{ slug: string }> },
) {
  const { slug } = await context.params;
  const ip = clientIp(request);
  const burst = rateLimit(`book-post:${ip}:${slug}`, 5, 10 * 60_000);
  if (!burst.allowed) {
    return NextResponse.json(
      { ok: false, message: "Too many booking attempts — please wait a few minutes." },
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
  if (parsed.data.company) {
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
  });
  if (!result.ok) {
    return NextResponse.json({ ok: false, code: result.code, message: result.message }, { status: 409 });
  }
  return NextResponse.json({ ok: true, ...result.data });
}
