"use server";

import { z } from "zod";
import { isTimeZone } from "@/lib/calendar/tz";
import { writeAudit } from "@/lib/server/audit";
import { generateAgendaForEvent, meetingPrepSummary } from "@/lib/server/calendar/ai";
import {
  conflictOptions,
  planFromRequest,
  type AssistantPlan,
  type ConflictOption,
} from "@/lib/server/calendar/assistant";
import { connectDevCalendarAccount, disconnectCalendarAccount } from "@/lib/server/calendar/connections";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import {
  cancelEvent,
  createEvent,
  deleteEvent,
  duplicateEvent,
  setRsvp,
  updateEvent,
  type EventScope,
} from "@/lib/server/calendar/operations";
import { dismissSyncIssue, retrySyncIssue } from "@/lib/server/calendar/push";
import { suggestTimes, type SuggestTimesResult } from "@/lib/server/calendar/suggest";
import { syncCalendarAccount } from "@/lib/server/calendar/sync";
import { prisma } from "@/lib/server/db";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

/**
 * Calendar mutations and lookups for the signed-in user. Every action checks
 * the session itself; ids from the client are re-checked for ownership in the
 * service it calls. Nothing is revalidated here: every page that shows events
 * renders per request, and the calendar reloads its own feed.
 */

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; message: string };

const SIGN_IN = { ok: false as const, message: "Your session has ended. Sign in again." };
const userId = async () => (await getSessionUser())?.id ?? null;
const text = (warnings: { message: string }[]) => warnings.map((warning) => warning.message);
const failure = (result: { message: string }) => ({ ok: false as const, message: result.message });

/* ─── Events ──────────────────────────────────────────────────────────────── */

export async function createEventAction(
  input: unknown,
): Promise<ActionResult<{ eventId: string; warnings: string[]; invitationsSent: number }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const result = await createEvent(id, input);
  if (!result.ok) return failure(result);
  const { eventId, warnings, invitationsSent } = result.data;
  return { ok: true, eventId, invitationsSent, warnings: text(warnings) };
}

export async function updateEventAction(
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  patch: unknown,
  options: { sendInvitations?: boolean } = {},
): Promise<ActionResult<{ eventId: string; warnings: string[]; invitationsSent: number }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const result = await updateEvent(id, eventId, occurrenceStartUtc, scope, patch, options);
  if (!result.ok) return failure(result);
  const { warnings, invitationsSent } = result.data;
  return { ok: true, eventId: result.data.eventId, invitationsSent, warnings: text(warnings) };
}

export async function endEventAction(
  mode: "cancel" | "delete",
  eventId: string,
  occurrenceStartUtc: string | null,
  scope: EventScope,
  notifyParticipants: boolean,
): Promise<ActionResult<{ warnings: string[] }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const run = mode === "cancel" ? cancelEvent : deleteEvent;
  const result = await run(id, eventId, occurrenceStartUtc, scope, { notifyParticipants });
  if (!result.ok) return failure(result);
  return { ok: true, warnings: text(result.data.warnings) };
}

export async function duplicateEventAction(
  eventId: string,
  occurrenceStartUtc: string | null,
): Promise<ActionResult<{ eventId: string }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const result = await duplicateEvent(id, eventId, { occurrenceStartUtc });
  if (!result.ok) return failure(result);
  return { ok: true, eventId: result.data.eventId };
}

export async function setRsvpAction(
  eventId: string,
  response: "accepted" | "declined" | "tentative",
): Promise<ActionResult> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const result = await setRsvp(id, eventId, z.enum(["accepted", "declined", "tentative"]).parse(response));
  if (!result.ok) return failure(result);
  return { ok: true };
}

/* ─── Finding times ───────────────────────────────────────────────────────── */

const suggestSchema = z.object({
  durationMinutes: z.number().min(5).max(1440),
  fromDay: z.iso.date().optional(),
  toDay: z.iso.date().optional(),
  timeZone: z.string().refine(isTimeZone).optional(),
  participants: z.array(z.object({ emailAddress: z.email(), optional: z.boolean().optional() })).max(50).optional(),
  excludeEventIds: z.array(z.string()).max(5).optional(),
  limit: z.number().int().min(1).max(12).optional(),
});

export async function suggestTimesAction(input: z.input<typeof suggestSchema>): Promise<ActionResult<{ result: SuggestTimesResult }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const parsed = suggestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, message: "Check the length and the guests' addresses first." };
  return { ok: true, result: await suggestTimes(id, parsed.data) };
}

export async function assistantAction(
  request: string,
  chosen: { emailAddress: string; name: string }[] = [],
): Promise<ActionResult<{ plan: AssistantPlan }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const value = String(request).trim();
  if (value.length < 4) return { ok: false, message: "Describe the meeting you want to schedule." };
  if (!rateLimit(`calendar-assistant:${id}`, 30, 60_000).allowed) {
    return { ok: false, message: "That was a lot of requests. Try again in a minute." };
  }
  return { ok: true, plan: await planFromRequest(id, value, { chosen }) };
}

const refSchema = z.object({ eventId: z.string(), occurrenceStartUtc: z.iso.datetime() });

export async function conflictOptionsAction(
  a: z.infer<typeof refSchema>,
  b: z.infer<typeof refSchema>,
): Promise<ActionResult<{ options: ConflictOption[] }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  return { ok: true, options: await conflictOptions(id, [refSchema.parse(a), refSchema.parse(b)]) };
}

/* ─── Preparation ─────────────────────────────────────────────────────────── */

export async function draftAgendaAction(eventId: string): Promise<ActionResult<{ agenda: string[]; engine: "llm" | "template" }>> {
  const id = await userId();
  return id ? generateAgendaForEvent(id, eventId) : SIGN_IN;
}

export async function prepSummaryAction(eventId: string) {
  const id = await userId();
  return id ? meetingPrepSummary(id, eventId) : SIGN_IN;
}

/* ─── Connected calendars ─────────────────────────────────────────────────── */

export async function connectDevCalendarAction(): Promise<ActionResult<{ synced: number }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const result = await connectDevCalendarAccount(id);
  return result.ok ? { ok: true, synced: result.synced } : failure(result);
}

export async function disconnectCalendarAction(accountId: string): Promise<ActionResult> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const result = await disconnectCalendarAccount(id, accountId);
  return result.ok ? { ok: true } : failure(result);
}

export async function syncCalendarNowAction(accountId: string): Promise<ActionResult<{ upserted: number; removed: number }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const result = await syncCalendarAccount(id, accountId);
  return result.ok ? { ok: true, upserted: result.data.upserted, removed: result.data.removed } : failure(result);
}

export async function resolveSyncIssueAction(eventId: string, choice: "retry" | "dismiss"): Promise<ActionResult> {
  const id = await userId();
  if (!id) return SIGN_IN;
  if (choice === "dismiss") {
    await dismissSyncIssue(id, eventId);
    return { ok: true };
  }
  const result = await retrySyncIssue(id, eventId);
  return result.ok ? { ok: true } : failure(result);
}

const COLOR = z.enum(["brand", "chart-1", "chart-2", "chart-3", "chart-4", "chart-5", "chart-6"]);

export async function updateCalendarAction(
  calendarId: string,
  patch: { isHidden?: boolean; colorToken?: string },
): Promise<ActionResult> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const parsed = z.object({ isHidden: z.boolean().optional(), colorToken: COLOR.optional() }).safeParse(patch);
  if (!parsed.success) return { ok: false, message: "That color isn't available." };
  await prisma.calendar.updateMany({ where: { id: calendarId, account: { userId: id } }, data: parsed.data });
  return { ok: true };
}

/** Adopts the browser's zone once, for people who never chose one. */
export async function adoptTimeZoneAction(timeZone: string): Promise<ActionResult> {
  const id = await userId();
  if (!id) return SIGN_IN;
  if (!isTimeZone(timeZone)) return { ok: false, message: "Unknown time zone." };
  await ensureSchedulingPreference(id);
  await prisma.schedulingPreference.updateMany({
    where: { userId: id, timeZoneSetAt: null },
    data: { timeZone, timeZoneSetAt: new Date() },
  });
  return { ok: true };
}

/* ─── From a conversation ─────────────────────────────────────────────────── */

/** Turns a reviewed suggestion from the Inbox into a tentative event. */
export async function createMeetingDraftFromConversationAction(input: {
  conversationId: string;
  title: string;
  participantEmails: string[];
  agendaItems: string[];
  /** Chosen in the review step; without it the draft gets a placeholder slot. */
  startUtc?: string;
  durationMinutes?: number;
  timeZone?: string;
}): Promise<ActionResult<{ eventId: string }>> {
  const id = await userId();
  if (!id) return SIGN_IN;
  const conversation = await prisma.conversation.findFirst({
    where: { id: input.conversationId, userId: id },
    select: { subject: true },
  });
  if (!conversation) return { ok: false, message: "Conversation not found." };

  const preference = await ensureSchedulingPreference(id);
  const timeZone = input.timeZone && isTimeZone(input.timeZone) ? input.timeZone : preference.timeZone;
  const minutes = Math.min(480, Math.max(15, Math.round(input.durationMinutes ?? preference.defaultDurationMinutes)));
  let start = input.startUtc ? new Date(input.startUtc) : null;
  if (start && !(start.getTime() > Date.now())) return { ok: false, message: "Choose a start time in the future." };
  if (!start) {
    const open = (await suggestTimes(id, { durationMinutes: minutes, timeZone, limit: 1 })).slots[0];
    if (!open) return { ok: false, message: "There's no open time in the next week. Choose one yourself." };
    start = new Date(open.startUtc);
  }
  const result = await createEvent(
    id,
    {
      title: input.title,
      description: `From the conversation “${conversation.subject}”.`,
      startUtc: start.toISOString(),
      endUtc: new Date(start.getTime() + minutes * 60_000).toISOString(),
      timeZone,
      status: "tentative",
      participants: input.participantEmails.map((emailAddress) => ({ emailAddress })),
      agenda: input.agendaItems,
      conversationId: input.conversationId,
    },
    { source: "inbox" },
  );
  if (!result.ok) return failure(result);
  await writeAudit({
    userId: id,
    action: "calendar.meeting-draft.create",
    targetType: "calendarEvent",
    targetId: result.data.eventId,
    metadata: { conversationId: input.conversationId },
  });
  return { ok: true, eventId: result.data.eventId };
}
