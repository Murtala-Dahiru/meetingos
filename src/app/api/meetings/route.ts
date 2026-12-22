import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { getTenantContext } from "@/lib/server/tenant";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { ensureMeetingRoom } from "@/lib/server/meetings/authorization";
import { ensureProviderRoom, meetingAudit } from "@/lib/server/meetings/livekit";
import { hashPassword } from "@/lib/server/crypto";

/**
 * POST /api/meetings — create a meeting (instant or scheduled).
 *
 * Instant meetings create the canonical MeetingRecord + reserve the media
 * room immediately and return the join route. Scheduled meetings create the
 * record (+ optional calendar event via the Calendar API in Phase 3 style)
 * and reserve the room lazily at join time.
 *
 * Authorization: any authenticated user (Demo Mode included — the demo user
 * owns its own isolated workspace).
 */

const bodySchema = z
  .object({
    title: z.string().trim().min(1).max(120).optional(),
    purpose: z.string().trim().max(280).optional(),
    // Instant: start now. Scheduled: future start (ISO).
    startUtc: z.string().datetime().optional(),
    durationMinutes: z.number().int().min(5).max(480).optional(),
    agenda: z.array(z.string().trim().max(200)).max(30).optional(),
    // Access policy set at creation.
    waitingRoomEnabled: z.boolean().optional(),
    passcode: z.string().min(4).max(100).optional(),
    guestsAllowed: z.boolean().optional(),
  })
  .refine((data) => !data.startUtc || !data.durationMinutes || data.durationMinutes >= 5, {
    message: "Duration must be at least 5 minutes",
  });

export async function POST(request: Request) {
  const ip = clientIp(request);
  const limit = rateLimit(`meetings-create:${ip}`, 20, 60_000);
  if (!limit.allowed) {
    return NextResponse.json(
      { ok: false, code: "rate-limited", message: "Too many requests. Wait a minute." },
      { status: 429 },
    );
  }

  const tenant = await getTenantContext();
  const user = tenant?.user ?? null;
  if (!tenant || !user) {
    return NextResponse.json(
      { ok: false, code: "unauthorized", message: "Sign in to create a meeting." },
      { status: 401 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, code: "invalid", message: "Check the meeting details and try again." },
      { status: 400 },
    );
  }
  const input = parsed.data;
  const instant = !input.startUtc;

  try {
    const start = instant ? new Date() : new Date(input.startUtc!);

    // Canonical record first — the single meeting identity.
    const record = await prisma.meetingRecord.create({
      data: {
        userId: user.id,
        // New meetings belong to the active organization (membership verified).
        organizationId: tenant.organization.id,
        // Instant meetings carry no calendar event; scheduled ones may link
        // one later through the Calendar UI.
        calendarEventId: null,
        origin: instant ? "instant" : "scheduled",
        title: input.title?.trim() || `${user.name.split(" ")[0]}'s meeting`,
        purpose: input.purpose?.trim() ?? "",
        status: "scheduled",
        scheduledStartUtc: start,
        agendaJson: JSON.stringify(input.agenda ?? []),
        source: "manual",
      },
    });

    // Reserve the media room (row only; provider room on first join).
    const meetingRoomId = await ensureMeetingRoom(record.id);

    // Access policy.
    await prisma.meetingAccessPolicy.create({
      data: {
        meetingRecordId: record.id,
        waitingRoomEnabled: input.waitingRoomEnabled ?? !instant, // instant = open door by default
        passcodeHash: input.passcode ? hashPassword(input.passcode) : null,
        guestsAllowed: input.guestsAllowed ?? true,
      },
    });

    if (instant) {
      // Eagerly create the provider room so the host lands in a live room.
      await ensureProviderRoom(record.id).catch(() => undefined);
    }

    await meetingAudit(meetingRoomId, user.id, "meeting.create", "success", {
      instant,
      title: record.title,
    }, ip);

    return NextResponse.json({
      ok: true,
      meeting: {
        id: record.id,
        title: record.title,
        scheduledStartUtc: record.scheduledStartUtc?.toISOString() ?? null,
        joinPath: `/meetings/join/${record.id}`,
        instant,
      },
    });
  } catch (error) {
    console.error("meetings create failed", error);
    return NextResponse.json(
      { ok: false, code: "server-error", message: "Couldn't create the meeting. Try again." },
      { status: 500 },
    );
  }
}
