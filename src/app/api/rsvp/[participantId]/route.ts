import { NextResponse } from "next/server";
import { z } from "zod";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { prisma } from "@/lib/server/db";
import { verifyRsvpToken } from "@/lib/server/calendar/invitations";
import { writeAudit } from "@/lib/server/audit";

const schema = z.object({
  response: z.enum(["accepted", "declined", "tentative"]),
  token: z.string().min(20).max(80),
});

/**
 * Guest RSVP through a signed per-participant link. The token is verified
 * against the participant row; nothing about other guests is exposed.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ participantId: string }> },
) {
  const { participantId } = await context.params;
  const ip = clientIp(request);
  const limit = rateLimit(`rsvp:${ip}`, 20, 10 * 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid response." }, { status: 400 });
  }
  if (!verifyRsvpToken(participantId, parsed.data.token)) {
    return NextResponse.json({ ok: false, message: "This RSVP link is invalid." }, { status: 403 });
  }

  const participant = await prisma.eventParticipant.findUnique({ where: { id: participantId } });
  if (!participant) {
    return NextResponse.json({ ok: false, message: "This invitation is no longer active." }, { status: 404 });
  }

  await prisma.eventParticipant.update({
    where: { id: participant.id },
    data: { rsvp: parsed.data.response, rsvpSource: "meetingos", rsvpAt: new Date() },
  });

  const event = await prisma.calendarEvent.findUnique({ where: { id: participant.eventId } });
  await writeAudit({
    userId: event?.ownerUserId,
    action: "calendar.event.rsvp-guest",
    targetType: "calendarEvent",
    targetId: participant.eventId,
    metadata: { response: parsed.data.response },
  });

  return NextResponse.json({ ok: true });
}
