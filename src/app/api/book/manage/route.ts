import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import {
      cancelBooking,
      getBookingByToken,
      getBookingSlots,
      rescheduleBooking,
    } from "@/lib/server/booking/service";
    import { prisma } from "@/lib/server/db";

/**
 * Booking self-service: guests manage their reservation with the expiring
 * token from their confirmation email. Actions: view, reschedule, cancel.
 */

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("reschedule"), token: z.string().min(20).max(80), slotStartUtc: z.string().datetime(), slotEndUtc: z.string().datetime() }),
  z.object({ action: z.literal("cancel"), token: z.string().min(20).max(80) }),
]);

export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = rateLimit(`book-manage:${ip}`, 12, 10 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests — try again shortly." }, { status: 429 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid request body." }, { status: 400 });
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  if (parsed.data.action === "cancel") {
    const result = await cancelBooking(parsed.data.token);
    return NextResponse.json(result, { status: result.ok ? 200 : 409 });
  }

  const result = await rescheduleBooking(parsed.data.token, parsed.data.slotStartUtc, parsed.data.slotEndUtc);
  return NextResponse.json(result, { status: result.ok ? 200 : 409 });
}

/** Booking details for the manage page (also used to fetch fresh slots). */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const type = url.searchParams.get("type");
  if (!token) return NextResponse.json({ ok: false, message: "Missing token." }, { status: 400 });

  const context = await getBookingByToken(token);
  if (!context) {
    return NextResponse.json({ ok: false, message: "This link is invalid or has expired." }, { status: 404 });
  }

  let slots: Awaited<ReturnType<typeof getBookingSlots>> | null = null;
  if (type && context.booking.status === "confirmed") {
    const preference = await prisma.schedulingPreference.findUnique({
      where: { userId: context.booking.organizerUserId },
      select: { bookingSlug: true },
    });
    if (preference) {
      slots = await getBookingSlots(preference.bookingSlug, context.meetingType.slug, 14);
    }
  }

  return NextResponse.json({
    ok: true,
    booking: {
      meetingTypeName: context.meetingType.name,
      status: context.booking.status,
      startUtc: context.booking.eventStartUtc.toISOString(),
      durationMinutes: context.meetingType.durationMinutes,
      location: context.meetingType.location,
      organizerTimeZone: context.event.timeZone,
      guestName: context.booking.guestName,
      cancelNoticeMinutes: context.meetingType.cancelNoticeMinutes,
      rescheduleNoticeMinutes: context.meetingType.rescheduleNoticeMinutes,
    },
    slots: slots?.ok ? slots.data : null,
  });
}
