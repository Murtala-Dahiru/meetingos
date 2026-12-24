import { NextResponse } from "next/server";
import { z } from "zod";
import { cancelBooking, getBookingByToken, getBookingSlots, rescheduleBooking } from "@/lib/server/booking/service";
import { prisma } from "@/lib/server/db";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";

/**
 * What a guest can do with the link from their confirmation: see open times,
 * reschedule, cancel. The token travels in the body so it stays out of logs.
 */

const token = z.string().min(20).max(80);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("slots"), token }),
  z.object({ action: z.literal("reschedule"), token, slotStartUtc: z.string().datetime(), slotEndUtc: z.string().datetime(), timeZone: z.string().max(60).optional() }),
  z.object({ action: z.literal("cancel"), token }),
]);

const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const key = `book-manage:${clientIp(request)}`;
  if (!rateLimit(key, 30, 10 * 60_000).allowed || !(await sharedRateLimit(key, 60, 10 * 60_000))) {
    return reply({ ok: false, message: "Too many requests. Try again in a few minutes." }, 429);
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return reply({ ok: false, message: "Invalid request." }, 400);
  const input = parsed.data;

  if (input.action === "cancel") {
    const result = await cancelBooking(input.token);
    return reply(result, result.ok ? 200 : 409);
  }
  if (input.action === "reschedule") {
    const result = await rescheduleBooking(input.token, input.slotStartUtc, input.slotEndUtc, input.timeZone);
    return reply(result, result.ok ? 200 : 409);
  }

  const context = await getBookingByToken(input.token);
  if (!context || !["confirmed", "pending"].includes(context.booking.status)) return reply({ ok: false, message: "This booking can't be changed any more." }, 404);
  const preference = await prisma.schedulingPreference.findUnique({
    where: { userId: context.booking.organizerUserId },
    select: { bookingSlug: true },
  });
  if (!preference) return reply({ ok: false, message: "This booking can't be changed any more." }, 404);
  // The booking being moved must not block the times around itself.
  const result = await getBookingSlots(preference.bookingSlug, context.meetingType.slug, 120, {
    replacing: { bookingId: context.booking.id, eventId: context.booking.eventId },
  });
  return result.ok ? reply({ ok: true, days: result.data.days }) : reply({ ok: false, message: result.message }, 404);
}
