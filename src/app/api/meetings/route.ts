import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { getPreferences } from "@/lib/server/settings/preferences";
import { NextResponse } from "next/server";
import { z } from "zod";
import { RECURRENCE_FREQS } from "@/lib/calendar/model";
import { isTimeZone } from "@/lib/calendar/tz";
import { createEvent } from "@/lib/server/calendar/operations";
import { hashPassword } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { ensureMeetingRoom } from "@/lib/server/meetings/authorization";
import { meetingAudit } from "@/lib/server/meetings/livekit";
import { roomPresetById, ROOM_PRESETS } from "@/lib/server/meetings/room-presets";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { getTenantContext } from "@/lib/server/tenant";

/**
 * POST /api/meetings — start a meeting now, or schedule one.
 *
 * A scheduled meeting is a Calendar event with a MeetingOS room, made by the
 * same code as in Calendar, so there is one record and one place to change
 * its time. Guests are added there too: nothing here writes to anybody.
 */

const presetIds = ROOM_PRESETS.map((preset) => preset.id) as [string, ...string[]];

const bodySchema = z.object({
  title: z.string().trim().max(120).optional(),
  purpose: z.string().trim().max(280).default(""),
  kind: z.enum(presetIds).default("team"),
  /** Left out: starts now. */
  startUtc: z.iso.datetime().optional(),
  durationMinutes: z.number().int().min(5).max(480).default(30),
  timeZone: z.string().refine(isTimeZone, "Unknown time zone").default("UTC"),
  repeat: z.object({ freq: z.enum(RECURRENCE_FREQS), interval: z.number().int().min(1).max(12) }).nullable().default(null),
  agenda: z.array(z.string().trim().min(1).max(200)).max(30).default([]),
  waitingRoomEnabled: z.boolean().optional(),
  passcode: z.string().trim().min(4).max(100).optional(),
  guestsAllowed: z.boolean().optional(),
  /** Only for a planned meeting. Calendar checks each address and invites them. */
  guests: z.array(z.object({ emailAddress: z.string().max(254), name: z.string().max(120).optional(), role: z.enum(["required", "optional"]) })).max(100).default([]),
});

const fail = (code: string, message: string, status: number) => NextResponse.json({ ok: false, code, message }, { status });

/** How long a meeting that was started and never entered is offered again. */
const UNUSED_MS = 60 * 60_000;

/**
 * "Start now" opens the preview first. Whoever turns back there and starts
 * again gets the same empty meeting, not a second one next to it. Only one
 * nobody has entered, prepared or protected.
 */
async function unusedMeeting(userId: string, organizationId: string, title: string, policy: { waitingRoomEnabled: boolean; guestsAllowed: boolean }) {
  const unused = await prisma.meetingRecord.findFirst({
    where: {
      userId,
      organizationId,
      origin: "instant",
      status: "scheduled",
      title,
      purpose: "",
      meetingKind: "team",
      agendaJson: "[]",
      agendaItems: { none: {} },
      createdAt: { gt: new Date(Date.now() - UNUSED_MS) },
      room: { status: "reserved", participants: { none: {} }, sessions: { none: {} } },
      accessPolicy: { ...policy, passcodeHash: null },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (unused) await prisma.meetingRecord.update({ where: { id: unused.id }, data: { scheduledStartUtc: new Date() } });
  return unused?.id ?? null;
}

export async function POST(request: Request) {
  const ip = clientIp(request);
  if (!rateLimit(`meetings-create:${ip}`, 20, 60_000).allowed) return fail("rate-limited", "Too many requests. Wait a minute.", 429);
  const tenant = await getTenantContext();
  if (!tenant) return fail("unauthorized", "Sign in to create a meeting.", 401);
  const { user, organization } = tenant;

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return fail("invalid", parsed.error.issues[0]?.message ?? "Check the meeting details.", 400);
  const input = parsed.data;
  const [{ preferences }, rules] = await Promise.all([getPreferences(user.id), getOrgPolicy(organization.id)]);
  // Asked for now, else the person's usual choice; the organization's rules stand above both.
  const policy = {
    waitingRoomEnabled: rules.requireWaitingRoom || (input.waitingRoomEnabled ?? (Boolean(input.startUtc) && preferences.meeting.waitingRoom)),
    passcodeHash: input.passcode ? hashPassword(input.passcode) : null,
    guestsAllowed: rules.guestsInMeetings && (input.guestsAllowed ?? preferences.meeting.guests),
  };

  try {
    let id: string;
    let warnings: string[] = [];
    if (input.startUtc) {
      const start = new Date(input.startUtc);
      if (start.getTime() < Date.now() - 5 * 60_000) return fail("invalid", "Choose a time in the future.", 400);
      const created = await createEvent(user.id, {
        title: input.title || "Meeting",
        description: input.purpose,
        videoProvider: "meetingos",
        startUtc: input.startUtc,
        endUtc: new Date(start.getTime() + input.durationMinutes * 60_000).toISOString(),
        timeZone: input.timeZone,
        recurrence: input.repeat,
        agenda: input.agenda,
        reminders: [{ kind: "minutes-before", minutesBefore: 10 }],
        participants: input.guests,
        sendInvitations: input.guests.length > 0,
      });
      if (!created.ok) return fail(created.code, created.message, created.code === "duplicate" ? 409 : 400);
      warnings = created.data.warnings.map((warning) => warning.message);
      const record = await prisma.meetingRecord.update({
        where: { calendarEventId: created.data.eventId },
        data: { meetingKind: input.kind, accessPolicy: { upsert: { create: policy, update: policy } } },
        select: { id: true },
      });
      id = record.id;
    } else {
      const title = input.title || `${user.name.split(" ")[0]}'s meeting`;
      const plain = !input.title && !input.purpose && !input.passcode && input.agenda.length === 0 && input.kind === "team";
      const again = plain ? await unusedMeeting(user.id, organization.id, title, { waitingRoomEnabled: policy.waitingRoomEnabled, guestsAllowed: policy.guestsAllowed }) : null;
      if (again) return NextResponse.json({ ok: true, meeting: { id: again, joinPath: `/meetings/join/${again}` }, warnings });
      const record = await prisma.meetingRecord.create({
        data: {
          userId: user.id,
          organizationId: organization.id,
          origin: "instant",
          source: "manual",
          title,
          purpose: input.purpose,
          meetingKind: input.kind,
          scheduledStartUtc: new Date(),
          agendaJson: JSON.stringify(input.agenda),
          accessPolicy: { create: policy },
        },
        select: { id: true },
      });
      id = record.id;
    }
    // The room is only reserved here; it opens when the first person joins.
    const roomId = await ensureMeetingRoom(id);
    await meetingAudit(roomId, user.id, "meeting.create", "success", { instant: !input.startUtc, preset: roomPresetById(input.kind).id }, ip);
    return NextResponse.json({ ok: true, meeting: { id, joinPath: `/meetings/join/${id}` }, warnings });
  } catch (error) {
    console.error("[meetings] create failed", error);
    return fail("server-error", "Couldn't create the meeting. Try again.", 500);
  }
}
