import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { personalOrganizationId } from "@/lib/server/tenant";
import { ensureMeetingRoom } from "@/lib/server/meetings/authorization";
import { meetingAudit } from "@/lib/server/meetings/livekit";

/**
 * POST /api/meetings/personal-room — provision (idempotently) the user's
 * personal meeting room: a canonical record flagged purpose="personal-room".
 *
 * The personal link is a stable JOIN PATH, not a permanently-live media
 * session: the provider room is created on first join, exactly like any
 * other meeting. The waiting room defaults to ON so strangers can't
 * surprise the owner.
 */
export async function POST() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, code: "unauthorized", message: "Sign in." }, { status: 401 });
  }

  const existing = await prisma.meetingRecord.findFirst({
    where: { userId: user.id, purpose: "personal-room" },
    orderBy: { createdAt: "asc" },
  });

  if (existing) {
    return NextResponse.json({
      ok: true,
      meeting: { id: existing.id, joinPath: `/meetings/join/${existing.id}` },
      created: false,
    });
  }

  const record = await prisma.meetingRecord.create({
    data: {
      userId: user.id,
      // A personal room is the user's own standing room: personal workspace.
      organizationId: await personalOrganizationId(user.id),
      calendarEventId: null,
      origin: "personal",
      title: `${user.name.split(" ")[0]}'s meeting room`,
      purpose: "personal-room",
      status: "scheduled",
      scheduledStartUtc: null,
      agendaJson: "[]",
      source: "manual",
    },
  });
  const meetingRoomId = await ensureMeetingRoom(record.id);
  await prisma.meetingAccessPolicy.create({
    data: { meetingRecordId: record.id, waitingRoomEnabled: true, guestsAllowed: true },
  });
  await meetingAudit(meetingRoomId, user.id, "personal-room.create", "success", {}, undefined);

  return NextResponse.json({
    ok: true,
    meeting: { id: record.id, joinPath: `/meetings/join/${record.id}` },
    created: true,
  });
}
