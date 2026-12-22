/**
 * Calendar write operations — validated CRUD with conflict warnings,
 * recurrence-scoped edits (this occurrence / this and future / series),
 * reminders, meeting records, participant notifications, and audit.
 *
 * Authorization: every operation scopes by ownerUserId; series occurrence
 * addressing uses (eventId, occurrenceStartUtc) so an edit can never leak
 * across users. Bookings go through the booking service instead, which
 * enforces availability transactionally.
 */

import { z } from "zod";
import { ownedEventsWhere } from "@/lib/server/tenant";
import type { CalendarEvent } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { validateEmail } from "@/lib/validation";
import {
  MEETING_KINDS,
  REMINDER_KINDS,
  SHOW_AS,
  VIDEO_PROVIDERS,
  EVENT_VISIBILITIES,
  RECURRENCE_FREQS,
  type CalendarEventView,
} from "@/lib/calendar/model";
import { getBusyIntervals, getEventDetail } from "./queries";
import { getOrgId, resolveOrCreateContact } from "./context";
import { localParts, dayKeyInZone, isTimeZone } from "@/lib/calendar/tz";
import { nextOccurrences } from "./recurrence";
import { queueInvitations } from "./invitations";
import { deliverDueReminders } from "./reminders";

export type OpResult<T = undefined> = { ok: true; data: T } | { ok: false; code: string; message: string };

/* ─── Input schema ────────────────────────────────────────────────────────── */

const participantSchema = z.object({
  emailAddress: z.string().refine((value) => validateEmail(value) === null, "Invalid email"),
  name: z.string().max(120).optional(),
  role: z.enum(["required", "optional"]).default("required"),
});

const reminderSchema = z
  .object({
    kind: z.enum(REMINDER_KINDS),
    minutesBefore: z.number().int().min(0).max(20160).optional(),
  })
  .refine((value) => value.kind !== "minutes-before" || value.minutesBefore !== undefined, {
    message: "minutes-before reminders need minutesBefore",
  });

export const eventInputSchema = z.object({
  title: z.string().trim().min(1, "Add a title").max(200),
  description: z.string().max(8000).optional().default(""),
  location: z.string().max(300).optional().default(""),
  meetingKind: z.enum(MEETING_KINDS).optional().default("other"),
  videoProvider: z.enum(VIDEO_PROVIDERS).optional().default("none"),
  isAllDay: z.boolean().optional().default(false),
  startUtc: z.string().datetime(),
  endUtc: z.string().datetime(),
  timeZone: z.string().refine((value) => isTimeZone(value), "Unknown time zone"),
  showAs: z.enum(SHOW_AS).optional().default("busy"),
  visibility: z.enum(EVENT_VISIBILITIES).optional().default("default"),
  recurrence: z
    .object({
      freq: z.enum(RECURRENCE_FREQS),
      interval: z.number().int().min(1).max(52).default(1),
      byDay: z.array(z.enum(["MO", "TU", "WE", "TH", "FR", "SA", "SU"])).max(7).optional(),
      count: z.number().int().min(1).max(365).optional(),
      until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    })
    .nullable()
    .optional(),
  participants: z.array(participantSchema).max(50).optional().default([]),
  agenda: z.array(z.string().trim().min(1).max(300)).max(30).optional().default([]),
  reminders: z.array(reminderSchema).max(5).optional().default([]),
  conversationId: z.string().nullable().optional(),
  calendarId: z.string().nullable().optional(),
  sendInvitations: z.boolean().optional().default(false),
});

export type EventInput = z.infer<typeof eventInputSchema>;

export type EventScope = "single" | "series" | "all";

export interface ConflictWarning {
  message: string;
}

/* ─── Helpers ─────────────────────────────────────────────────────────────── */

async function validateCommon(userId: string, input: EventInput): Promise<OpResult<{ orgId: string; calendarId: string | null }>> {
  if (new Date(input.endUtc) <= new Date(input.startUtc)) {
    return { ok: false, code: "invalid", message: "The end time must be after the start time." };
  }
  if (input.isAllDay === false && new Date(input.startUtc).getTime() < Date.now() - 60 * 60_000) {
    // Allowed (calendars keep records) — surfaced as a warning by the caller.
  }
  if (input.recurrence?.until) {
    const startKey = dayKeyInZone(new Date(input.startUtc), input.timeZone);
    if (input.recurrence.until < startKey) {
      return { ok: false, code: "invalid", message: "The recurrence end date is before the first occurrence." };
    }
  }
  if (input.conversationId) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: input.conversationId, userId },
      select: { id: true },
    });
    if (!conversation) return { ok: false, code: "invalid", message: "Related conversation not found." };
  }
  if (input.calendarId) {
    const calendar = await prisma.calendar.findFirst({
      where: { id: input.calendarId, account: { userId } },
      select: { id: true, isWritable: true },
    });
    if (!calendar || !calendar.isWritable) {
      return { ok: false, code: "invalid", message: "That calendar is not writable." };
    }
  }
  const orgId = await getOrgId(userId);
  if (!orgId) return { ok: false, code: "invalid", message: "No organization membership found." };
  return { ok: true, data: { orgId, calendarId: input.calendarId ?? null } };
}

async function conflictWarnings(
  userId: string,
  startUtc: Date,
  endUtc: Date,
  excludeEventId?: string,
): Promise<ConflictWarning[]> {
  const busy = await getBusyIntervals(userId, new Date(startUtc.getTime() - 1), new Date(endUtc.getTime() + 1));
  const conflicts = busy.filter(
    (interval) =>
      new Date(interval.startUtc) < endUtc &&
      new Date(interval.endUtc) > startUtc,
  );
  void excludeEventId;
  return conflicts.map(() => ({ message: "This time overlaps an existing busy event on your calendar." }));
}

async function notifyUserParticipants(
  event: { id: string; title: string },
  emails: string[],
  kind: "invited" | "updated" | "cancelled" | "rescheduled",
): Promise<void> {
  if (emails.length === 0) return;
  const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
  const labels: Record<typeof kind, string> = {
    invited: "Invitation",
    updated: "Updated invitation",
    cancelled: "Cancelled",
    rescheduled: "Rescheduled",
  };
  await prisma.notification.createMany({
    data: users.map((user) => ({
      userId: user.id,
      kind: "calendar",
      title: `${labels[kind]}: ${event.title}`,
      body: null,
      href: `/calendar?event=${event.id}`,
    })),
  });
}

function reminderDueAt(startUtc: Date, kind: string, minutesBefore?: number): Date {
  if (kind === "at-start") return startUtc;
  return new Date(startUtc.getTime() - (minutesBefore ?? 0) * 60_000);
}

async function nextSeriesStartUtc(row: CalendarEvent, fromUtc: Date): Promise<Date | null> {
  const { decodeRecurrence } = await import("./recurrence");
  const spec = decodeRecurrence(row);
  if (!spec) return row.startUtc;
  const upcoming = nextOccurrences(
    { startUtc: row.startUtc, endUtc: row.endUtc, timeZone: row.timeZone, recurrence: spec },
    fromUtc,
    1,
  );
  return upcoming[0]?.startUtc ?? row.startUtc;
}

async function writeReminders(
  userId: string,
  eventId: string,
  row: { startUtc: Date; recurrenceFreq: string | null },
  reminders: { kind: string; minutesBefore?: number }[],
): Promise<void> {
  await prisma.eventReminder.deleteMany({ where: { eventId } });
  if (reminders.length === 0) return;
  const anchor = row.recurrenceFreq
    ? (await nextSeriesStartUtc(row as CalendarEvent, new Date())) ?? row.startUtc
    : row.startUtc;
  await prisma.eventReminder.createMany({
    data: reminders.map((reminder) => ({
      userId,
      eventId,
      kind: reminder.kind,
      minutesBefore: reminder.minutesBefore ?? null,
      dueAt: reminderDueAt(anchor, reminder.kind, reminder.minutesBefore),
    })),
  });
}

async function upsertMeetingRecord(
  userId: string,
  event: { id: string; orgId: string; title: string; startUtc: Date; conversationId: string | null },
  input: { agenda?: string[]; description?: string; meetingKind?: EventInput["meetingKind"]; source?: string },
): Promise<void> {
  const source = input.source ?? "calendar";
  const existing = await prisma.meetingRecord.findUnique({ where: { calendarEventId: event.id } });
  if (existing) {
    await prisma.meetingRecord.update({
      where: { id: existing.id },
      data: {
        title: event.title,
        purpose: input.description ?? existing.purpose,
        scheduledStartUtc: event.startUtc,
        agendaJson: JSON.stringify(input.agenda ?? (JSON.parse(existing.agendaJson) as string[])),
      },
    });
    return;
  }
  // Native MeetingOS video meetings always get a canonical record — the
  // join link and (lazily) the media room hang off it.
  const isNativeVideo = input.meetingKind !== undefined && (input as { videoProvider?: string }).videoProvider === "meetingos";
  const shouldCreate = isNativeVideo || (input.agenda?.length ?? 0) > 0 || source !== "calendar";
  if (!shouldCreate) return;
  const created = await prisma.meetingRecord.create({
    data: {
      userId,
      // The meeting belongs to the event's organization (DB-enforced).
      organizationId: event.orgId,
      calendarEventId: event.id,
      title: event.title,
      purpose: input.description ?? "",
      scheduledStartUtc: event.startUtc,
      agendaJson: JSON.stringify(input.agenda ?? []),
      source,
    },
  });
  if (isNativeVideo) {
    const { ensureMeetingRoom } = await import("../meetings/authorization");
    await ensureMeetingRoom(created.id);
    await prisma.meetingAccessPolicy.upsert({
      where: { meetingRecordId: created.id },
      create: { meetingRecordId: created.id, waitingRoomEnabled: true },
      update: {},
    });
  }
}

async function syncParticipants(
  userId: string,
  eventId: string,
  event: { startUtc: Date; endUtc: Date; timeZone: string },
  participants: { emailAddress: string; name?: string; role: "required" | "optional" }[],
  organizerEmail: string,
  organizerName: string,
): Promise<string[]> {
  const existing = await prisma.eventParticipant.findMany({ where: { eventId } });
  const existingByEmail = new Map(existing.map((participant) => [participant.emailAddress, participant]));

  const emails: string[] = [];
  for (const participant of participants) {
    const email = participant.emailAddress.trim().toLowerCase();
    emails.push(email);
    const contactId = await resolveOrCreateContact(userId, email, participant.name);
    const current = existingByEmail.get(email);
    if (current) {
      if (current.role !== "organizer") {
        await prisma.eventParticipant.update({
          where: { id: current.id },
          data: { name: participant.name?.trim() || current.name, role: participant.role, contactId },
        });
      }
    } else {
      await prisma.eventParticipant.create({
        data: {
          eventId,
          emailAddress: email,
          name: participant.name?.trim() || email.split("@")[0]!,
          role: participant.role,
          rsvp: "pending",
          rsvpSource: "unknown",
          contactId,
        },
      });
    }
    existingByEmail.delete(email);
  }

  // The organizer participates too (rsvp accepted by definition).
  if (!existingByEmail.has(organizerEmail) && !emails.includes(organizerEmail)) {
    await prisma.eventParticipant.create({
      data: {
        eventId,
        emailAddress: organizerEmail,
        name: organizerName,
        role: "organizer",
        rsvp: "accepted",
        rsvpSource: "meetingos",
        rsvpAt: new Date(),
      },
    });
    emails.push(organizerEmail);
  } else {
    const organizerRow = await prisma.eventParticipant.findFirst({
      where: { eventId, emailAddress: organizerEmail },
    });
    if (organizerRow && organizerRow.role !== "organizer") {
      await prisma.eventParticipant.update({
        where: { id: organizerRow.id },
        data: { role: "organizer", rsvp: "accepted", rsvpSource: "meetingos", rsvpAt: new Date() },
      });
    }
  }

  // Remaining rows (removed participants) are deleted.
  const removed = [...existingByEmail.values()].filter((participant) => participant.role !== "organizer");
  if (removed.length) {
    await prisma.eventParticipant.deleteMany({ where: { id: { in: removed.map((r) => r.id) } } });
  }

  void event;
  return emails;
}

/* ─── Create ──────────────────────────────────────────────────────────────── */

export async function createEvent(
  userId: string,
  rawInput: unknown,
): Promise<OpResult<{ eventId: string; warnings: ConflictWarning[]; invitationsQueued: boolean }>> {
  const parsed = eventInputSchema.safeParse(rawInput);
  if (!parsed.success) {
    return { ok: false, code: "invalid", message: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const input = parsed.data;
  const context = await validateCommon(userId, input);
  if (!context.ok) return context;

  // Duplicate-submit guard: an identical event created seconds ago.
  const duplicate = await prisma.calendarEvent.findFirst({
    where: {
      ownerUserId: userId,
      title: input.title,
      startUtc: new Date(input.startUtc),
      deletedAt: null,
      createdAt: { gte: new Date(Date.now() - 15_000) },
    },
    select: { id: true },
  });
  if (duplicate) {
    return { ok: false, code: "duplicate", message: "That event was just created — refresh to see it." };
  }

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, code: "not-found", message: "Account not found." };

  const warnings = await conflictWarnings(userId, new Date(input.startUtc), new Date(input.endUtc));

  const event = await prisma.calendarEvent.create({
    data: {
      orgId: context.data.orgId,
      ownerUserId: userId,
      calendarId: context.data.calendarId,
      provider: context.data.calendarId ? "dev" : "meetingos", // external calendar pushes sync later
      title: input.title,
      description: input.description,
      location: input.location,
      meetingKind: input.meetingKind,
      videoProvider: input.videoProvider,
      startUtc: new Date(input.startUtc),
      endUtc: new Date(input.endUtc),
      isAllDay: input.isAllDay,
      timeZone: input.timeZone,
      showAs: input.showAs,
      visibility: input.visibility,
      recurrenceFreq: input.recurrence?.freq ?? null,
      recurrenceInterval: input.recurrence?.interval ?? 1,
      recurrenceByDay: input.recurrence?.byDay?.join(",") ?? null,
      recurrenceCount: input.recurrence?.count ?? null,
      recurrenceUntil: input.recurrence?.until ?? null,
      conversationId: input.conversationId ?? null,
      source: "user",
    },
  });

  const emails = await syncParticipants(userId, event.id, event, input.participants, user.email, user.name);
  await writeReminders(userId, event.id, event, input.reminders);
  await upsertMeetingRecord(userId, event, {
    agenda: input.agenda,
    description: input.description,
    meetingKind: input.meetingKind,
    source: input.participants.length > 0 || input.agenda.length > 0 ? "calendar" : undefined,
  });
  await notifyUserParticipants(event, emails, "invited");

  let invitationsQueued = false;
  if (input.sendInvitations && input.participants.length > 0) {
    const result = await queueInvitations(userId, event.id, "invite");
    invitationsQueued = result.ok;
    if (!result.ok) warnings.push({ message: `Invitations could not be sent: ${result.message}` });
  }

  // Push to a connected external calendar when one was selected.
  if (context.data.calendarId) {
    const { pushEventToProvider } = await import("./sync");
    await pushEventToProvider(userId, event.id);
  }

  await writeAudit({
    userId,
    action: "calendar.event.create",
    targetType: "calendarEvent",
    targetId: event.id,
    metadata: { title: input.title, recurring: Boolean(input.recurrence), participants: input.participants.length },
  });

  return { ok: true, data: { eventId: event.id, warnings, invitationsQueued } };
}

/* ─── Update ──────────────────────────────────────────────────────────────── */

const patchSchema = eventInputSchema.partial();

export async function updateEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  rawPatch: unknown,
  options: { notifyParticipants?: boolean; sendInvitations?: boolean } = {},
): Promise<OpResult<{ warnings: ConflictWarning[]; invitationsQueued: boolean }>> {
  const parsed = patchSchema.safeParse(rawPatch);
  if (!parsed.success) {
    return { ok: false, code: "invalid", message: parsed.error.issues[0]?.message ?? "Invalid input" };
  }
  const patch = parsed.data;
  const row = await prisma.calendarEvent.findFirst({ where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null } });
  if (!row) return { ok: false, code: "not-found", message: "Event not found." };

  const isSeries = row.recurrenceFreq !== null;
  const editingOccurrence = isSeries && occurrenceStartUtc !== null && scope !== "all";

  // Merge the patch over current values for validation.
  const merged = {
    title: patch.title ?? row.title,
    description: patch.description ?? row.description,
    location: patch.location ?? row.location,
    meetingKind: patch.meetingKind ?? (row.meetingKind as EventInput["meetingKind"]),
    videoProvider: patch.videoProvider ?? (row.videoProvider as EventInput["videoProvider"]),
    isAllDay: patch.isAllDay ?? row.isAllDay,
    startUtc: patch.startUtc ?? row.startUtc.toISOString(),
    endUtc: patch.endUtc ?? row.endUtc.toISOString(),
    timeZone: patch.timeZone ?? row.timeZone,
    showAs: patch.showAs ?? (row.showAs as EventInput["showAs"]),
    visibility: patch.visibility ?? (row.visibility as EventInput["visibility"]),
    recurrence: "recurrence" in patch ? patch.recurrence : undefined,
    participants: patch.participants,
    agenda: patch.agenda,
    reminders: patch.reminders,
    conversationId: "conversationId" in patch ? patch.conversationId : undefined,
    calendarId: "calendarId" in patch ? patch.calendarId : undefined,
    sendInvitations: patch.sendInvitations ?? false,
  };
  const context = await validateCommon(userId, merged as EventInput);
  if (!context.ok) return context;
  if (new Date(merged.endUtc) <= new Date(merged.startUtc)) {
    return { ok: false, code: "invalid", message: "The end time must be after the start time." };
  }

  const warnings = await conflictWarnings(
    userId,
    new Date(merged.startUtc),
    new Date(merged.endUtc),
    eventId,
  );

  if (editingOccurrence && scope === "single") {
    // Patch one occurrence through an EventException row.
    const occurrence = new Date(occurrenceStartUtc!);
    const patchPayload: Record<string, string> = {};
    if (patch.startUtc) patchPayload.startUtc = patch.startUtc;
    if (patch.endUtc) patchPayload.endUtc = patch.endUtc;
    if (patch.title) patchPayload.title = patch.title;
    if (patch.location !== undefined) patchPayload.location = patch.location;
    if (patch.description !== undefined) patchPayload.description = patch.description;
    await prisma.eventException.upsert({
      where: { seriesEventId_occurrenceStartUtc: { seriesEventId: row.id, occurrenceStartUtc: occurrence } },
      create: { seriesEventId: row.id, occurrenceStartUtc: occurrence, kind: "modified", patchJson: JSON.stringify(patchPayload) },
      update: {
        kind: "modified",
        patchJson: JSON.stringify({
          ...JSON.parse(
            (
              await prisma.eventException.findUnique({
                where: { seriesEventId_occurrenceStartUtc: { seriesEventId: row.id, occurrenceStartUtc: occurrence } },
              })
            )?.patchJson ?? "{}",
          ),
          ...patchPayload,
        }),
      },
    });
  } else if (editingOccurrence && scope === "series") {
    // "This and future": truncate the original series and continue as a new one.
    const splitInstant = new Date(occurrenceStartUtc!);
    const splitKey = dayKeyInZone(splitInstant, row.timeZone);
    const [y, m, d] = splitKey.split("-").map(Number);
    const untilDate = new Date(Date.UTC(y!, m! - 1, d! - 1));
    const untilKey = `${untilDate.getUTCFullYear()}-${String(untilDate.getUTCMonth() + 1).padStart(2, "0")}-${String(untilDate.getUTCDate()).padStart(2, "0")}`;

    await prisma.eventException.deleteMany({
      where: { seriesEventId: row.id, occurrenceStartUtc: { gte: splitInstant } },
    });
    await prisma.calendarEvent.update({
      where: { id: row.id },
      data: { recurrenceUntil: untilKey },
    });

    const seriesPatch: Record<string, unknown> = {
      title: merged.title,
      description: merged.description,
      location: merged.location,
      startUtc: new Date(merged.startUtc),
      endUtc: new Date(new Date(merged.startUtc).getTime() + (new Date(merged.endUtc).getTime() - new Date(row.startUtc).getTime())),
      timeZone: merged.timeZone,
    };
    const newSeries = await prisma.calendarEvent.create({
      data: {
        orgId: row.orgId,
        ownerUserId: row.ownerUserId,
        calendarId: row.calendarId,
        provider: row.provider,
        title: seriesPatch.title as string,
        description: seriesPatch.description as string,
        location: seriesPatch.location as string,
        meetingKind: merged.meetingKind,
        videoProvider: merged.videoProvider,
        startUtc: seriesPatch.startUtc as Date,
        endUtc: seriesPatch.endUtc as Date,
        isAllDay: merged.isAllDay,
        timeZone: merged.timeZone,
        showAs: merged.showAs,
        visibility: merged.visibility,
        recurrenceFreq: row.recurrenceFreq,
        recurrenceInterval: row.recurrenceInterval,
        recurrenceByDay: row.recurrenceByDay,
        recurrenceCount: row.recurrenceCount,
        recurrenceUntil: row.recurrenceUntil === untilKey ? null : row.recurrenceUntil,
        conversationId: row.conversationId,
        source: row.source,
      },
    });
    // Carry participants/reminders/meeting record links to the continuation.
    const participants = await prisma.eventParticipant.findMany({ where: { eventId: row.id } });
    if (participants.length) {
      await prisma.eventParticipant.createMany({
        data: participants.map((participant) => ({
          eventId: newSeries.id,
          emailAddress: participant.emailAddress,
          name: participant.name,
          role: participant.role,
          rsvp: participant.rsvp,
          rsvpSource: participant.rsvpSource,
          rsvpAt: participant.rsvpAt,
          contactId: participant.contactId,
        })),
      });
    }
    if (patch.reminders) await writeReminders(userId, newSeries.id, newSeries, patch.reminders);

    await writeAudit({
      userId,
      action: "calendar.event.reschedule-series",
      targetType: "calendarEvent",
      targetId: newSeries.id,
      metadata: { fromSeries: row.id, from: occurrenceStartUtc },
    });
  } else {
    // Single event, or the entire series.
    const data: Record<string, unknown> = {};
    if (patch.title !== undefined) data.title = patch.title;
    if (patch.description !== undefined) data.description = patch.description;
    if (patch.location !== undefined) data.location = patch.location;
    if (patch.meetingKind !== undefined) data.meetingKind = patch.meetingKind;
    if (patch.videoProvider !== undefined) data.videoProvider = patch.videoProvider;
    if (patch.isAllDay !== undefined) data.isAllDay = patch.isAllDay;
    if (patch.startUtc !== undefined) data.startUtc = new Date(patch.startUtc);
    if (patch.endUtc !== undefined) data.endUtc = new Date(patch.endUtc);
    if (patch.timeZone !== undefined) data.timeZone = patch.timeZone;
    if (patch.showAs !== undefined) data.showAs = patch.showAs;
    if (patch.visibility !== undefined) data.visibility = patch.visibility;
    if (patch.conversationId !== undefined) data.conversationId = patch.conversationId;
    if ("recurrence" in patch) {
      data.recurrenceFreq = patch.recurrence?.freq ?? null;
      data.recurrenceInterval = patch.recurrence?.interval ?? 1;
      data.recurrenceByDay = patch.recurrence?.byDay?.join(",") ?? null;
      data.recurrenceCount = patch.recurrence?.count ?? null;
      data.recurrenceUntil = patch.recurrence?.until ?? null;
    }
    await prisma.calendarEvent.update({ where: { id: row.id }, data });

    if (patch.reminders) {
      await writeReminders(userId, row.id, { startUtc: new Date(merged.startUtc), recurrenceFreq: patch.recurrence ? patch.recurrence.freq : row.recurrenceFreq } as CalendarEvent, patch.reminders);
    }
    await upsertMeetingRecord(userId, { id: row.id, orgId: row.orgId, title: merged.title, startUtc: new Date(merged.startUtc), conversationId: row.conversationId }, {
      agenda: patch.agenda,
      description: patch.description,
      meetingKind: merged.meetingKind,
    });
  }

  // Participants are shared across the series (documented limitation).
  if (patch.participants) {
    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (user) {
      await syncParticipants(userId, row.id, row, patch.participants, user.email, user.name);
      await notifyUserParticipants({ id: row.id, title: merged.title }, patch.participants.map((p) => p.emailAddress), "updated");
    }
  }

  let invitationsQueued = false;
  if (options.sendInvitations ?? patch.sendInvitations) {
    const result = await queueInvitations(userId, row.id, patch.endUtc ? "reschedule" : "update");
    invitationsQueued = result.ok;
    if (!result.ok) warnings.push({ message: `Invitations could not be sent: ${result.message}` });
  } else if (options.notifyParticipants) {
    const participants = await prisma.eventParticipant.findMany({ where: { eventId: row.id } });
    await notifyUserParticipants({ id: row.id, title: merged.title }, participants.map((p) => p.emailAddress), "updated");
  }

  // Provider mapping refresh when the event lives on a connected calendar.
  if (row.calendarId) {
    const { pushEventToProvider } = await import("./sync");
    await pushEventToProvider(userId, row.id);
  }

  await writeAudit({
    userId,
    action: "calendar.event.update",
    targetType: "calendarEvent",
    targetId: row.id,
    metadata: { scope, occurrenceStartUtc, fields: Object.keys(patch).slice(0, 12) },
  });

  return { ok: true, data: { warnings, invitationsQueued } };
}

/* ─── Move / resize (drag interactions) ───────────────────────────────────── */

export async function moveEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  newStartUtc: string,
  newEndUtc: string,
): Promise<OpResult<{ warnings: ConflictWarning[] }>> {
  const row = await prisma.calendarEvent.findFirst({ where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null } });
  if (!row) return { ok: false, code: "not-found", message: "Event not found." };
  if (new Date(newEndUtc) <= new Date(newStartUtc)) {
    return { ok: false, code: "invalid", message: "The event would have a non-positive duration." };
  }
  if (row.recurrenceFreq && occurrenceStartUtc) {
    return updateEvent(userId, eventId, occurrenceStartUtc, "single", {
      startUtc: newStartUtc,
      endUtc: newEndUtc,
    });
  }
  const warnings = await conflictWarnings(userId, new Date(newStartUtc), new Date(newEndUtc), eventId);
  await prisma.calendarEvent.update({
    where: { id: row.id },
    data: { startUtc: new Date(newStartUtc), endUtc: new Date(newEndUtc) },
  });
  await prisma.eventReminder.updateMany({
    where: { eventId: row.id },
    data: { deliveredAt: null },
  });
  await writeRemindersForMove(userId, row.id, new Date(newStartUtc));
  await writeAudit({
    userId,
    action: "calendar.event.move",
    targetType: "calendarEvent",
    targetId: row.id,
    metadata: { newStartUtc, occurrenceStartUtc },
  });
  return { ok: true, data: { warnings } };
}

async function writeRemindersForMove(userId: string, eventId: string, newStart: Date): Promise<void> {
  const reminders = await prisma.eventReminder.findMany({ where: { eventId } });
  for (const reminder of reminders) {
    await prisma.eventReminder.update({
      where: { id: reminder.id },
      data: { dueAt: reminderDueAt(newStart, reminder.kind, reminder.minutesBefore ?? undefined) },
    });
  }
  void userId;
}

/* ─── Cancel / delete / duplicate ─────────────────────────────────────────── */

export async function cancelEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  options: { notifyParticipants?: boolean } = {},
): Promise<OpResult> {
  const row = await prisma.calendarEvent.findFirst({ where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null } });
  if (!row) return { ok: false, code: "not-found", message: "Event not found." };

  if (row.recurrenceFreq && occurrenceStartUtc && scope === "single") {
    await prisma.eventException.upsert({
      where: { seriesEventId_occurrenceStartUtc: { seriesEventId: row.id, occurrenceStartUtc: new Date(occurrenceStartUtc) } },
      create: { seriesEventId: row.id, occurrenceStartUtc: new Date(occurrenceStartUtc), kind: "cancelled", patchJson: "{}" },
      update: { kind: "cancelled" },
    });
  } else {
    await prisma.calendarEvent.update({ where: { id: row.id }, data: { status: "cancelled" } });
    await prisma.booking.updateMany({ where: { eventId: row.id, status: "confirmed" }, data: { status: "cancelled" } });
    await prisma.meetingRecord.updateMany({ where: { calendarEventId: row.id }, data: { status: "cancelled" } });
  }

  if (options.notifyParticipants) {
    const participants = await prisma.eventParticipant.findMany({ where: { eventId: row.id } });
    await notifyUserParticipants({ id: row.id, title: row.title }, participants.map((p) => p.emailAddress), "cancelled");
    await queueInvitations(userId, row.id, "cancel").catch(() => undefined);
  }

  await writeAudit({
    userId,
    action: "calendar.event.cancel",
    targetType: "calendarEvent",
    targetId: row.id,
    metadata: { scope, occurrenceStartUtc },
  });
  return { ok: true, data: undefined };
}

export async function deleteEvent(
  userId: string,
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
): Promise<OpResult> {
  const row = await prisma.calendarEvent.findFirst({ where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null } });
  if (!row) return { ok: false, code: "not-found", message: "Event not found." };

  if (row.recurrenceFreq && occurrenceStartUtc && scope === "single") {
    await prisma.eventException.upsert({
      where: { seriesEventId_occurrenceStartUtc: { seriesEventId: row.id, occurrenceStartUtc: new Date(occurrenceStartUtc) } },
      create: { seriesEventId: row.id, occurrenceStartUtc: new Date(occurrenceStartUtc), kind: "cancelled", patchJson: "{}" },
      update: { kind: "cancelled" },
    });
  } else {
    await prisma.calendarEvent.update({ where: { id: row.id }, data: { deletedAt: new Date(), status: "cancelled" } });
    await prisma.booking.updateMany({ where: { eventId: row.id, status: "confirmed" }, data: { status: "cancelled" } });
    await prisma.meetingRecord.updateMany({ where: { calendarEventId: row.id }, data: { status: "cancelled" } });
  }

  await writeAudit({
    userId,
    action: "calendar.event.delete",
    targetType: "calendarEvent",
    targetId: row.id,
    metadata: { scope, occurrenceStartUtc },
  });
  return { ok: true, data: undefined };
}

export async function duplicateEvent(userId: string, eventId: string): Promise<OpResult<{ eventId: string }>> {
  const row = await prisma.calendarEvent.findFirst({ where: { id: eventId, ...ownedEventsWhere(userId), deletedAt: null } });
  if (!row) return { ok: false, code: "not-found", message: "Event not found." };

  const duration = row.endUtc.getTime() - row.startUtc.getTime();
  const dayLater = new Date(row.startUtc.getTime() + 86_400_000);
  const copy = await prisma.calendarEvent.create({
    data: {
      orgId: row.orgId,
      ownerUserId: row.ownerUserId,
      calendarId: row.calendarId,
      provider: "meetingos",
      title: `${row.title} (copy)`,
      description: row.description,
      location: row.location,
      meetingKind: row.meetingKind,
      videoProvider: row.videoProvider,
      startUtc: dayLater,
      endUtc: new Date(dayLater.getTime() + duration),
      isAllDay: row.isAllDay,
      timeZone: row.timeZone,
      showAs: row.showAs,
      visibility: row.visibility,
      source: "user",
    },
  });
  await writeAudit({
    userId,
    action: "calendar.event.duplicate",
    targetType: "calendarEvent",
    targetId: copy.id,
    metadata: { source: row.id },
  });
  return { ok: true, data: { eventId: copy.id } };
}

/* ─── RSVP (in-app participants) ──────────────────────────────────────────── */

export async function setRsvp(
  userId: string,
  eventId: string,
  response: "accepted" | "declined" | "tentative",
): Promise<OpResult> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  const row = await prisma.calendarEvent.findFirst({ where: { id: eventId, deletedAt: null } });
  if (!user || !row) return { ok: false, code: "not-found", message: "Event not found." };

  const participant = await prisma.eventParticipant.findFirst({
    where: { eventId, emailAddress: user.email },
  });
  if (!participant) {
    return { ok: false, code: "forbidden", message: "You are not a participant of this event." };
  }
  await prisma.eventParticipant.update({
    where: { id: participant.id },
    data: { rsvp: response, rsvpSource: "meetingos", rsvpAt: new Date() },
  });
  await writeAudit({
    userId,
    action: "calendar.event.rsvp",
    targetType: "calendarEvent",
    targetId: eventId,
    metadata: { response },
  });
  return { ok: true, data: undefined };
}

/** Refreshes reminder delivery on authenticated activity (calendar/home load). */
export async function refreshReminders(userId: string): Promise<number> {
  return deliverDueReminders(userId);
}

/** Convenience wrapper for the event drawer. */
export async function getEventView(userId: string, eventId: string): Promise<CalendarEventView | null> {
  return getEventDetail(userId, eventId);
}

/* Local time of the series start in its zone — used by the split logic. */
export function seriesLocalDayKey(row: { startUtc: Date; timeZone: string }): string {
  return dayKeyInZone(row.startUtc, row.timeZone);
}

export function localWeekdayLabel(row: { startUtc: Date; timeZone: string }): string {
  const parts = localParts(row.startUtc, row.timeZone);
  return ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"][parts.weekday] ?? "";
}
