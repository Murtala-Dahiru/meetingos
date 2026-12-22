"use server";

/**
 * Calendar server actions — the mutation surface for the calendar UI.
 * Each action authorizes through the session and returns plain results the
 * client can render (Phase 2 conventions).
 */

import { revalidatePath } from "next/cache";
import { getSessionUser } from "@/lib/server/session";
import type { CalendarEventView } from "@/lib/calendar/model";
import {
  cancelEvent,
  createEvent,
  deleteEvent,
  duplicateEvent,
  moveEvent,
  setRsvp,
  updateEvent,
  type EventScope,
} from "@/lib/server/calendar/operations";
import {
  connectDevCalendarAccount,
  disconnectCalendarAccount,
  getSyncIssues,
  retrySyncIssue,
  syncCalendarAccount,
} from "@/lib/server/calendar/sync";
import {
  conflictResolutions,
  generateAgendaForEvent,
  meetingPrepSummary,
  parseSchedulingRequest,
  suggestTimes,
} from "@/lib/server/calendar/ai";
import { getCalendarList, getConflicts, getEventDetail } from "@/lib/server/calendar/queries";
import { deliverDueReminders } from "@/lib/server/calendar/reminders";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";

async function requireUserId(): Promise<string | null> {
  const user = await getSessionUser();
  return user?.id ?? null;
}

function refresh() {
  revalidatePath("/calendar");
  revalidatePath("/home");
}

export async function createEventAction(input: unknown): Promise<
  { ok: true; eventId: string; warnings: string[] } | { ok: false; message: string }
> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in to create events." };
  const result = await createEvent(userId, input);
  if (result.ok) {
    refresh();
    return { ok: true, eventId: result.data.eventId, warnings: result.data.warnings.map((w) => w.message) };
  }
  return result;
}

export async function updateEventAction(
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  patch: unknown,
  options: { notifyParticipants?: boolean; sendInvitations?: boolean } = {},
): Promise<{ ok: true; warnings: string[] } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in to edit events." };
  const result = await updateEvent(userId, eventId, occurrenceStartUtc, scope, patch, options);
  if (result.ok) {
    refresh();
    return { ok: true, warnings: result.data.warnings.map((w) => w.message) };
  }
  return result;
}

export async function moveEventAction(
  eventId: string,
  occurrenceStartUtc: string | null,
  newStartUtc: string,
  newEndUtc: string,
): Promise<{ ok: true; warnings: string[] } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in to move events." };
  const result = await moveEvent(userId, eventId, occurrenceStartUtc, newStartUtc, newEndUtc);
  if (result.ok) {
    refresh();
    return { ok: true, warnings: result.data.warnings.map((w) => w.message) };
  }
  return result;
}

export async function cancelEventAction(
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  notifyParticipants: boolean,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const result = await cancelEvent(userId, eventId, occurrenceStartUtc, scope, { notifyParticipants });
  refresh();
  return result.ok ? { ok: true } : result;
}

export async function deleteEventAction(
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const result = await deleteEvent(userId, eventId, occurrenceStartUtc, scope);
  refresh();
  return result.ok ? { ok: true } : result;
}

export async function duplicateEventAction(
  eventId: string,
): Promise<{ ok: true; eventId: string } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const result = await duplicateEvent(userId, eventId);
  if (result.ok) refresh();
  return result.ok ? { ok: true, eventId: result.data.eventId } : result;
}

export async function setRsvpAction(
  eventId: string,
  response: "accepted" | "declined" | "tentative",
): Promise<{ ok: true } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  const result = await setRsvp(userId, eventId, response);
  refresh();
  return result.ok ? { ok: true } : result;
}

/* ─── Intelligence ────────────────────────────────────────────────────────── */

export async function suggestTimesAction(input: {
  durationMinutes: number;
  days?: number;
  timeZone?: string;
  participantEmails?: string[];
  preferPartOfDay?: "morning" | "afternoon" | "evening";
}) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  const result = await suggestTimes(userId, input);
  return { ok: true as const, ...result };
}

export async function assistantParseAction(
  text: string,
): Promise<
  | { ok: true; intent: Awaited<ReturnType<typeof parseSchedulingRequest>>; suggestions: Awaited<ReturnType<typeof suggestTimes>> }
  | { ok: false; message: string }
> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };
  if (text.trim().length < 4) return { ok: false, message: "Describe the meeting you want to schedule." };

  const intent = await parseSchedulingRequest(userId, text);

  // Resolve participant names against real contacts and members — never invented.
  if (intent.participantNames.length > 0 && intent.participantEmails.length === 0) {
    const contacts = await prisma.contact.findMany({ where: { userId } });
    for (const name of intent.participantNames) {
      const contact = contacts.find(
        (candidate) => candidate.name.toLowerCase().includes(name.toLowerCase()),
      );
      if (contact) intent.participantEmails.push(contact.emailAddress);
    }
  }

  const suggestions = await suggestTimes(userId, {
    durationMinutes: intent.durationMinutes ?? 30,
    days: 7,
    timeZone: intent.timeZone ?? undefined,
    participantEmails: intent.participantEmails,
    preferPartOfDay: intent.dateHint.partOfDay ?? undefined,
  });

  await writeAudit({
    userId,
    action: "calendar.assistant.parse",
    metadata: { engine: intent.engine, emails: intent.participantEmails.length },
  });
  return { ok: true, intent, suggestions };
}

export async function generateAgendaAction(eventId: string) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  const result = await generateAgendaForEvent(userId, eventId);
  refresh();
  return result;
}

export async function prepSummaryAction(eventId: string) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  return meetingPrepSummary(userId, eventId);
}

export async function conflictResolutionsAction(eventAId: string, eventBId: string) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  return { ok: true as const, resolutions: await conflictResolutions(userId, eventAId, eventBId) };
}

export async function todaysConflictsAction() {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, conflicts: [] };
  const now = new Date();
  const dayStart = new Date(now);
  dayStart.setHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);
  return { ok: true as const, conflicts: await getConflicts(userId, dayStart, dayEnd) };
}

/* ─── Accounts & sync ─────────────────────────────────────────────────────── */

export async function connectDevCalendarAction() {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  const result = await connectDevCalendarAccount(userId);
  refresh();
  return result.ok
    ? { ok: true as const, synced: result.synced }
    : { ok: false as const, message: result.message };
}

export async function disconnectCalendarAction(accountId: string) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  const result = await disconnectCalendarAccount(userId, accountId);
  refresh();
  return result.ok ? { ok: true as const } : { ok: false as const, message: result.message };
}

export async function syncCalendarNowAction(accountId: string) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  const result = await syncCalendarAccount(userId, accountId, "incremental");
  refresh();
  return result.ok
    ? { ok: true as const, ...result.data }
    : { ok: false as const, message: result.message };
}

export async function retrySyncIssueAction(eventId: string) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, message: "Sign in first." };
  const result = await retrySyncIssue(userId, eventId);
  refresh();
  return result.ok ? { ok: true as const } : { ok: false as const, message: result.message };
}

export async function toggleCalendarVisibilityAction(calendarId: string, isHidden: boolean) {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const };
  await prisma.calendar.updateMany({
    where: { id: calendarId, account: { userId } },
    data: { isHidden },
  });
  refresh();
  return { ok: true as const };
}

export async function refreshCalendarMetaAction() {
  const userId = await requireUserId();
  if (!userId) return { ok: false as const, calendars: [], syncIssues: [] };
  await deliverDueReminders(userId);
  return {
    ok: true as const,
    calendars: await getCalendarList(userId),
    syncIssues: await getSyncIssues(userId),
  };
}

/* ─── Cross-module: inbox → meeting draft ────────────────────────────────── */

/**
 * Activates the Phase 2 calendarContract seam: a suggestion prepared in the
 * Inbox becomes a real tentative event linked to its source conversation.
 */
export async function createMeetingDraftFromConversationAction(input: {
  conversationId: string;
  title: string;
  participantEmails: string[];
  agendaItems: string[];
}): Promise<{ ok: true; eventId: string } | { ok: false; message: string }> {
  const userId = await requireUserId();
  if (!userId) return { ok: false, message: "Sign in first." };

  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, userId },
  });
  if (!conversation) return { ok: false, message: "Conversation not found." };

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, message: "Account not found." };

  // Draft lands next week at a stable morning slot — the user edits before confirming.
  const start = new Date(Date.now() + 7 * 86_400_000);
  start.setUTCHours(15, 0, 0, 0);
  const result = await createEvent(userId, {
    title: input.title,
    description: `Draft meeting prepared from “${conversation.subject}”. Edit the time and details, then send invitations.`,
    meetingKind: "custom",
    startUtc: start.toISOString(),
    endUtc: new Date(start.getTime() + 30 * 60_000).toISOString(),
    timeZone: "UTC",
    participants: input.participantEmails.map((email) => ({ emailAddress: email, role: "required" as const })),
    agenda: input.agendaItems,
    conversationId: input.conversationId,
  });
  if (!result.ok) return result;

  await prisma.calendarEvent.update({
    where: { id: result.data.eventId },
    data: { status: "tentative", source: "inbox" },
  });
  await writeAudit({
    userId,
    action: "calendar.meeting-draft.create",
    targetType: "calendarEvent",
    targetId: result.data.eventId,
    metadata: { conversationId: input.conversationId },
  });
  refresh();
  return { ok: true, eventId: result.data.eventId };
}

export async function getEventDetailAction(eventId: string): Promise<CalendarEventView | null> {
  const userId = await requireUserId();
  if (!userId) return null;
  return getEventDetail(userId, eventId);
}
