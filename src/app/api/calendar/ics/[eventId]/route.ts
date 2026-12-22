import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { verifyIcsToken, buildIcs } from "@/lib/server/calendar/ics";
import { rsvpTokenFor } from "@/lib/server/calendar/invitations";

/**
 * Public signed .ics download for an event a guest was invited to. The HMAC
 * token scopes access to this single event; private events redact nothing
 * here because guests already received the invitation.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  const { eventId } = await context.params;
  const token = new URL(request.url).searchParams.get("token") ?? "";
  if (!verifyIcsToken(eventId, token)) {
    return NextResponse.json({ ok: false, message: "Invalid calendar link." }, { status: 403 });
  }

  const event = await prisma.calendarEvent.findFirst({
    where: { id: eventId, deletedAt: null },
    include: { participants: true },
  });
  if (!event) {
    return NextResponse.json({ ok: false, message: "Event not found." }, { status: 404 });
  }

  const organizer = event.participants.find((participant) => participant.role === "organizer");
  const ics = buildIcs({
    uid: `event-${event.id}@meetingos.local`,
    title: event.title,
    description: event.description,
    location: event.location,
    startUtc: event.startUtc,
    endUtc: event.endUtc,
    isAllDay: event.isAllDay,
    timeZone: event.timeZone,
    organizer: organizer ? { email: organizer.emailAddress, name: organizer.name } : undefined,
    attendees: event.participants
      .filter((participant) => participant.role !== "organizer")
      .map((participant) => ({ email: participant.emailAddress, name: participant.name })),
    status: event.status === "cancelled" ? "CANCELLED" : event.status === "tentative" ? "TENTATIVE" : "CONFIRMED",
    recurrence: event.recurrenceFreq
      ? {
          freq: event.recurrenceFreq as "daily" | "weekly" | "monthly",
          interval: event.recurrenceInterval,
          byDay: event.recurrenceByDay?.split(","),
          count: event.recurrenceCount ?? undefined,
          until: event.recurrenceUntil ?? undefined,
        }
      : undefined,
  });
  void rsvpTokenFor;

  return new NextResponse(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="meetingos-event.ics"`,
    },
  });
}
