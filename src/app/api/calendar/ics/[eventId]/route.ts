import { NextResponse } from "next/server";
import { getGuestIcs } from "@/lib/server/booking/service";
import { buildIcs, icsInputFor } from "@/lib/server/calendar/ics";
import { verifyLinkToken } from "@/lib/server/calendar/tokens";
import { prisma } from "@/lib/server/db";

/**
 * Calendar file behind a signed link. The two kinds of link are not
 * interchangeable: a booking guest's version leaves out the organizer's notes.
 */
export async function GET(request: Request, context: { params: Promise<{ eventId: string }> }) {
  const { eventId } = await context.params;
  const token = new URL(request.url).searchParams.get("token");
  let ics: string | null = null;
  if (verifyLinkToken("booking-ics", eventId, token)) {
    ics = await getGuestIcs(eventId);
  } else if (verifyLinkToken("ics", eventId, token)) {
    const event = await prisma.calendarEvent.findFirst({
      where: { id: eventId, deletedAt: null },
      include: { participants: true, exceptions: true },
    });
    ics = event ? buildIcs(icsInputFor(event)) : null;
  } else {
    return NextResponse.json({ ok: false, message: "Invalid calendar link." }, { status: 403 });
  }
  if (!ics) return NextResponse.json({ ok: false, message: "Event not found." }, { status: 404 });
  return new NextResponse(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="meeting.ics"',
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
