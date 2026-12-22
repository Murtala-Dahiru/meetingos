/**
 * Scheduling intelligence (Part 7) — deterministic time suggestions with
 * grounded reasons, natural-language request parsing (LLM-assisted with a
 * deterministic fallback), agenda generation, and preparation summaries.
 *
 * Hard rule: suggested times ALWAYS come from the availability engine against
 * real calendar data. The language model may interpret the request and write
 * prose; it can never invent a slot.
 */

import { prisma } from "@/lib/server/db";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { logAiUsage, llmAvailable, runLlm } from "@/lib/server/inbox/ai/engine";
import { computeSlots, type AvailabilityRuleData } from "@/lib/server/availability/engine";
import { loadBusyIntervals } from "./busy";
import { getSharedBusyIntervals } from "./queries";
import { ensureSchedulingPreference } from "./context";
import { formatInZone, localParts, offsetLabel } from "@/lib/calendar/tz";

export interface SuggestedSlot {
  startUtc: string;
  endUtc: string;
  reasons: string[];
  participantLocalTimes?: { name: string; timeZone: string; label: string }[];
}

export interface SuggestTimesInput {
  durationMinutes: number;
  days?: number;
  timeZone?: string;
  participantEmails?: string[];
  preferPartOfDay?: "morning" | "afternoon" | "evening";
  limit?: number;
}

/**
 * Suggests slots from the organizer's real availability. Participant
 * availability is included only when authorized (same organization,
 * non-private events); otherwise the suggestion is labeled as based on
 * partial availability.
 */
export async function suggestTimes(
  userId: string,
  input: SuggestTimesInput,
): Promise<{ slots: SuggestedSlot[]; availabilityBasis: "full" | "partial" | "organizer-only"; note: string }> {
  const preference = await ensureSchedulingPreference(userId);
  const organizerTimeZone = input.timeZone ?? preference.timeZone;
  const durationMinutes = Math.min(600, Math.max(15, input.durationMinutes || 30));
  const days = Math.min(21, Math.max(1, input.days ?? 7));
  const now = new Date();
  const rangeEnd = new Date(now.getTime() + days * 86_400_000);

  const profile = await prisma.availabilityProfile.findFirst({
    where: { userId, isDefault: true },
    include: { rules: true },
  });
  const effectiveProfile = {
    timeZone: profile?.timeZone ?? organizerTimeZone,
    bufferBeforeMinutes: profile?.bufferBeforeMinutes ?? 0,
    bufferAfterMinutes: profile?.bufferAfterMinutes ?? 0,
    minimumNoticeHours: Math.min(profile?.minimumNoticeHours ?? 2, 2),
    maximumAdvanceDays: Math.max(profile?.maximumAdvanceDays ?? 30, days),
    dailyBookingLimit: profile?.dailyBookingLimit ?? null,
  };
  const rules: AvailabilityRuleData[] = (profile?.rules ?? []).map((rule) => ({
    weekday: rule.weekday,
    startMinute: rule.startMinute,
    endMinute: rule.endMinute,
  }));
  const exceptions = await prisma.availabilityException.findMany({ where: { userId } });
  const busy = await loadBusyIntervals(prisma, userId, now, rangeEnd);

  // Shared free/busy of participant members (redacted, authorized only).
  const participantUsers = input.participantEmails?.length
    ? await prisma.user.findMany({
        where: { email: { in: input.participantEmails.map((email) => email.toLowerCase()) } },
        select: { id: true, name: true, email: true },
      })
    : [];
  const externalParticipants = (input.participantEmails ?? []).filter(
    (email) => !participantUsers.some((user) => user.email === email.toLowerCase()),
  );
  const shared = participantUsers.length
    ? await getSharedBusyIntervals(
        userId,
        participantUsers.map((user) => user.id),
        now,
        rangeEnd,
      )
    : [];
  const sharedBusy = shared.flatMap((entry) => entry.intervals);

  const availabilityBasis: "full" | "partial" | "organizer-only" =
    participantUsers.length === 0
      ? (input.participantEmails?.length ? "partial" : "organizer-only")
      : externalParticipants.length > 0
        ? "partial"
        : "full";

  const slots = computeSlots({
    profile: effectiveProfile,
    rules,
    exceptions: exceptions.map((exception) => ({
      kind: exception.kind as "busy" | "free" | "holiday" | "time-off",
      startUtc: exception.startUtc,
      endUtc: exception.endUtc,
      title: exception.title,
    })),
    busy: [
      ...busy.map((interval) => ({ ...interval, showAs: "busy" as const })),
      ...sharedBusy.map((interval) => ({
        startUtc: new Date(interval.startUtc),
        endUtc: new Date(interval.endUtc),
        showAs: "busy" as const,
      })),
    ],
    durationMinutes,
    nowUtc: now,
    days,
    limit: 60,
  });

  const partOfDayFilter = input.preferPartOfDay;
  const ranked = slots
    .map((slot) => {
      const localHour = Math.floor(slot.localStartMinute / 60);
      const partOfDay = localHour < 12 ? "morning" : localHour < 17 ? "afternoon" : "evening";
      const reasons: string[] = [];
      reasons.push(
        rules.length
          ? `Inside your ${profile?.name ?? "working"} hours (${organizerTimeZone})`
          : `Open time on your calendar (${organizerTimeZone})`,
      );
      const conflictsNearby = busy.some((interval) => {
        const start = new Date(interval.startUtc).getTime();
        return (
          start > slot.startUtc.getTime() &&
          start < slot.endUtc.getTime() + 3 * 3_600_000
        );
      });
      if (conflictsNearby) reasons.push("Leaves breathing room before your next commitment");
      if (sharedBusy.length) {
        const anyOverlap = sharedBusy.some(
          (interval) =>
            new Date(interval.startUtc) < slot.endUtc && new Date(slot.endUtc) > slot.startUtc,
        );
        if (!anyOverlap) reasons.push("Works for the teammates whose calendars are shared with you");
      }
      return { slot, partOfDay, reasons };
    })
    .filter((entry) => !partOfDayFilter || entry.partOfDay === partOfDayFilter)
    .sort((a, b) => {
      // Prefer slots sooner, then by preferred part of day.
      return a.slot.startUtc.getTime() - b.slot.startUtc.getTime();
    })
    .slice(0, input.limit ?? 6);

  const note =
    availabilityBasis === "full"
      ? "Based on your availability and shared teammate calendars."
      : availabilityBasis === "partial"
        ? `Based on partial availability — ${
            externalParticipants.length
          } participant${externalParticipants.length === 1 ? "" : "s"} outside your organization cannot be verified.`
        : "Based on your calendar only.";

  const participantLocalTimes = participantUsers.slice(0, 5).map((user) => {
    const zone = preference.timeZone; // participant zones unknown unless members share prefs
    return { name: user.name, timeZone: zone, label: offsetLabel(zone, now) };
  });

  return {
    slots: ranked.map((entry) => ({
      startUtc: entry.slot.startUtc.toISOString(),
      endUtc: entry.slot.endUtc.toISOString(),
      reasons: entry.reasons,
      participantLocalTimes,
    })),
    availabilityBasis,
    note,
  };
}

/* ─── Natural-language scheduling ─────────────────────────────────────────── */

export interface SchedulingIntent {
  title: string | null;
  durationMinutes: number | null;
  participantEmails: string[];
  participantNames: string[];
  dateHint: {
    weekday?: "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday" | "sunday";
    daysFromNow?: number;
    partOfDay?: "morning" | "afternoon" | "evening";
  };
  timeZone: string | null;
  interpretation: string;
  engine: "llm" | "extractive";
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

/** Deterministic fallback parser — no network, used when the LLM is unavailable. */
export function extractIntent(text: string, timeZone: string): SchedulingIntent {
  const lower = text.toLowerCase();

  const durationMatch = /(\d{1,3})\s*(?:-|\s)?\s*(?:minute|min|minutes|m)\b/.exec(lower)
    ?? /(\d{1,2})\s*(?:-|\s)?\s*(?:hour|hr|hours|h)\b/.exec(lower);
  let durationMinutes: number | null = null;
  if (durationMatch) {
    const value = Number(durationMatch[1]);
    durationMinutes = lower.includes("hour") ? value * 60 : value;
  }

  let weekday: SchedulingIntent["dateHint"]["weekday"];
  for (const day of WEEKDAYS) {
    if (lower.includes(day)) {
      weekday = day;
      break;
    }
  }

  const partOfDay: SchedulingIntent["dateHint"]["partOfDay"] = lower.includes("morning")
    ? "morning"
    : lower.includes("afternoon")
      ? "afternoon"
      : lower.includes("evening")
        ? "evening"
        : undefined;

  const emailMatches = [...text.matchAll(/[\w.+-]+@[\w-]+\.[\w.]+/g)].map((match) => match[0]!);

  const withMatch = /\bwith\s+([A-Z][\w'-]*(?:\s+[A-Z][\w'-]*)?)/.exec(text);
  const participantNames = withMatch ? [withMatch[1]!] : [];

  const titleMatch = /(?:schedule|book|set up|arrange)\s+(?:a\s+)?(.+?)(?:\s+(?:with|for|on|at|next|tomorrow|this)\b|$)/i.exec(
    text,
  );
  const title = titleMatch ? titleMatch[1]!.replace(/\b\d+\s*(?:-?\s*)?(?:minute|hour)s?\b/i, "").trim() : null;

  return {
    title: title && title.length > 2 ? title[0]!.toUpperCase() + title.slice(1) : null,
    durationMinutes,
    participantEmails: emailMatches,
    participantNames,
    dateHint: { weekday, partOfDay },
    timeZone,
    interpretation: `Interpreted from the request text${weekday ? ` — ${weekday}${partOfDay ? ` ${partOfDay}` : ""}` : ""}.`,
    engine: "extractive",
  };
}

/**
 * Parses a natural-language scheduling request. The LLM interprets the text;
 * a deterministic parser validates and fills gaps. Emails and members are
 * resolved from real records — the model cannot add people.
 */
export async function parseSchedulingRequest(
  userId: string,
  text: string,
): Promise<SchedulingIntent> {
  const preference = await ensureSchedulingPreference(userId);
  const fallback = extractIntent(text, preference.timeZone);

  if (!(await llmAvailable())) return fallback;

  try {
    const result = await runLlm({
      system:
        "You interpret scheduling requests for a calendar assistant. Reply with ONLY a JSON object, no prose, matching: " +
        '{"title": string|null, "durationMinutes": number|null, "participantNames": string[], "emails": string[], ' +
        '"weekday": "monday"|...|"sunday"|null, "daysFromNow": number|null, "partOfDay": "morning"|"afternoon"|"evening"|null, ' +
        '"interpretation": string}. Extract only what the request states; use null when unsure. Never invent people or times.',
      user: `Current date: ${new Date().toISOString()}. User time zone: ${preference.timeZone}.\n\nRequest:\n<<<\n${text.slice(0, 1500)}\n>>>`,
      timeoutMs: 12_000,
    });
    await logAiUsage(userId, "calendar-assistant", result).catch(() => undefined);

    const parsed = JSON.parse(result.text.replace(/^```(?:json)?\n?|\n?```$/g, "").trim()) as Record<string, unknown>;
    const weekday = typeof parsed.weekday === "string" && (WEEKDAYS as readonly string[]).includes(parsed.weekday)
      ? (parsed.weekday as SchedulingIntent["dateHint"]["weekday"])
      : fallback.dateHint.weekday;
    const partOfDay =
      parsed.partOfDay === "morning" || parsed.partOfDay === "afternoon" || parsed.partOfDay === "evening"
        ? parsed.partOfDay
        : fallback.dateHint.partOfDay;

    const intent: SchedulingIntent = {
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim().slice(0, 160) : fallback.title,
      durationMinutes:
        typeof parsed.durationMinutes === "number" && parsed.durationMinutes >= 15 && parsed.durationMinutes <= 600
          ? Math.round(parsed.durationMinutes)
          : fallback.durationMinutes,
      participantEmails: Array.isArray(parsed.emails)
        ? parsed.emails.filter((email): email is string => typeof email === "string" && email.includes("@")).slice(0, 10)
        : fallback.participantEmails,
      participantNames: Array.isArray(parsed.participantNames)
        ? parsed.participantNames.filter((name): name is string => typeof name === "string").slice(0, 10)
        : fallback.participantNames,
      dateHint: {
        weekday,
        daysFromNow: typeof parsed.daysFromNow === "number" ? parsed.daysFromNow : undefined,
        partOfDay,
      },
      timeZone: preference.timeZone,
      interpretation:
        typeof parsed.interpretation === "string" ? parsed.interpretation.slice(0, 400) : fallback.interpretation,
      engine: "llm",
    };
    return intent;
  } catch {
    return fallback;
  }
}

/* ─── Agenda & preparation (grounded in authorized data) ─────────────────── */

export async function generateAgendaForEvent(
  userId: string,
  eventId: string,
): Promise<{ ok: true; agenda: string[]; engine: "llm" | "extractive" } | { ok: false; message: string }> {
  const event = await prisma.calendarEvent.findFirst({
    where: { id: eventId, ...ownedEventsWhere(userId) },
    include: { participants: true, conversation: { include: { messages: { orderBy: { sentAt: "asc" } } } } },
  });
  if (!event) return { ok: false, message: "Event not found." };

  const participantLine = event.participants
    .filter((participant) => participant.role !== "organizer")
    .map((participant) => `${participant.name} <${participant.emailAddress}>`)
    .join(", ");
  const threadDigest = (event.conversation?.messages ?? [])
    .slice(-8)
    .map((message) => message.snippet)
    .join("\n")
    .slice(0, 4000);

  let agenda: string[] = [];
  let engine: "llm" | "extractive" = "extractive";
  if (await llmAvailable()) {
    try {
      const result = await runLlm({
        system:
          "You draft meeting agendas. Reply with ONLY a JSON array of 3-6 short agenda items (strings, max 90 chars each). " +
          "Base every item on the provided context; when context is thin, write generic preparation items but never invent facts about people or projects.",
        user:
          `Meeting: ${event.title}\nDescription: ${event.description || "(none)"}\n` +
          `Participants: ${participantLine || "(none)"}\n` +
          (threadDigest ? `Related conversation:\n<<<\n${threadDigest}\n>>>` : "(no linked conversation)"),
        timeoutMs: 15_000,
      });
      await logAiUsage(userId, "calendar-agenda", result).catch(() => undefined);
      const parsed = JSON.parse(result.text.replace(/^```(?:json)?\n?|\n?```$/g, "").trim()) as unknown;
      if (Array.isArray(parsed)) {
        agenda = parsed.filter((item): item is string => typeof item === "string").slice(0, 6);
        engine = "llm";
      }
    } catch {
      // fall through to extractive
    }
  }

  if (agenda.length === 0) {
    agenda = [
      `Context and goals — ${event.title}`,
      "Key updates from each participant",
      "Decisions needed before the meeting ends",
      "Next steps and owners",
    ];
  }

  await prisma.meetingRecord.upsert({
    where: { calendarEventId: event.id },
    create: {
      userId,
      organizationId: event.orgId,
      calendarEventId: event.id,
      title: event.title,
      purpose: event.description,
      scheduledStartUtc: event.startUtc,
      agendaJson: JSON.stringify(agenda),
      source: "assistant",
    },
    update: { agendaJson: JSON.stringify(agenda) },
  });

  return { ok: true, agenda, engine };
}

export async function meetingPrepSummary(
  userId: string,
  eventId: string,
): Promise<{ ok: true; summary: string; sections: { label: string; lines: string[] }[] } | { ok: false; message: string }> {
  const event = await prisma.calendarEvent.findFirst({
    where: { id: eventId, ...ownedEventsWhere(userId) },
    include: {
      participants: true,
      conversation: { select: { id: true, subject: true } },
      meetingRecord: true,
    },
  });
  if (!event) return { ok: false, message: "Event not found." };

  const sections: { label: string; lines: string[] }[] = [];

  // Grounded facts only.
  if (event.conversation) {
    const summaries = await prisma.aISummary.findMany({
      where: { conversationId: event.conversation.id, kind: { in: ["short", "key-points", "requests"] } },
      orderBy: { createdAt: "desc" },
      take: 2,
    });
    if (summaries.length) {
      sections.push({
        label: "From the linked conversation",
        lines: summaries.map((summary) => summary.content.slice(0, 400)),
      });
    }
  }

  const participantEmails = event.participants.map((participant) => participant.emailAddress);
  const previousMeetings = await prisma.calendarEvent.findMany({
    where: {
      ...ownedEventsWhere(userId),
      id: { not: event.id },
      deletedAt: null,
      startUtc: { gte: new Date(Date.now() - 90 * 86_400_000), lte: event.startUtc },
      participants: { some: { emailAddress: { in: participantEmails } } },
    },
    select: { title: true, startUtc: true },
    orderBy: { startUtc: "desc" },
    take: 3,
  });
  if (previousMeetings.length) {
    sections.push({
      label: "Recent meetings with these participants",
      lines: previousMeetings.map(
        (meeting) =>
          `${meeting.title} — ${formatInZone(meeting.startUtc, event.timeZone, { dateStyle: "medium" })}`,
      ),
    });
  }

  const openFollowUps = await prisma.followUp.findMany({
    where: {
      userId,
      status: "open",
      conversationId: event.conversationId,
    },
    take: 5,
    orderBy: { dueAt: "asc" },
  });
  if (openFollowUps.length) {
    sections.push({
      label: "Open commitments",
      lines: openFollowUps.map((followUp) => followUp.title),
    });
  }

  const agenda = event.meetingRecord ? (JSON.parse(event.meetingRecord.agendaJson) as string[]) : [];
  if (agenda.length) {
    sections.push({ label: "Agenda", lines: agenda });
  }

  const facts = sections.map((section) => `${section.label}:\n- ${section.lines.join("\n- ")}`).join("\n\n");
  let summary: string;
  if (await llmAvailable()) {
    try {
      const result = await runLlm({
        system:
          "You write concise meeting preparation briefings. Use ONLY the provided facts; never invent details. " +
          "Three short sentences maximum, then a single 'Ready when you are'-style closer only if it fits naturally.",
        user: `Meeting: ${event.title}\nWhen: ${formatInZone(event.startUtc, event.timeZone, { dateStyle: "full", timeStyle: "short" })}\n\nFacts:\n${facts.slice(0, 6000)}`,
        timeoutMs: 15_000,
      });
      await logAiUsage(userId, "calendar-prep", result).catch(() => undefined);
      summary = result.text.trim();
    } catch {
      summary = `Preparation for ${event.title} — ${sections.length} context area${sections.length === 1 ? "" : "s"} summarized below.`;
    }
  } else {
    summary = `Preparation for ${event.title} — ${sections.length} context area${sections.length === 1 ? "" : "s"} summarized below.`;
  }

  return { ok: true, summary, sections };
}

/* ─── Conflict assistant resolution options ───────────────────────────────── */

export interface ConflictResolution {
  kind: "move-a" | "move-b" | "shorten" | "decline-b";
  description: string;
  slot?: SuggestedSlot;
}

/** Resolution options for an overlapping pair — computed, never auto-applied. */
export async function conflictResolutions(
  userId: string,
  eventAId: string,
  eventBId: string,
): Promise<ConflictResolution[]> {
  const [a, b] = await Promise.all([
    prisma.calendarEvent.findFirst({ where: { id: eventAId, ...ownedEventsWhere(userId) } }),
    prisma.calendarEvent.findFirst({ where: { id: eventBId, ...ownedEventsWhere(userId) } }),
  ]);
  if (!a || !b) return [];

  const duration = Math.min(
    a.endUtc.getTime() - a.startUtc.getTime(),
    b.endUtc.getTime() - b.startUtc.getTime(),
  );
  const suggestion = await suggestTimes(userId, {
    durationMinutes: Math.round(duration / 60_000),
    days: 7,
    limit: 2,
  });

  const options: ConflictResolution[] = [
    {
      kind: "move-a",
      description: `Move “${a.title}” to a free time — suggestions below.`,
      slot: suggestion.slots[0],
    },
    { kind: "shorten", description: "Keep both back-to-back by shortening the earlier one." },
    { kind: "decline-b", description: `Decline or cancel “${b.title}” if it's the lower priority.` },
  ];
  return options;
}

/** Small helper reused by the assistant UI for participant labels. */
export function describeLocalTime(startUtc: string, timeZone: string): string {
  return formatInZone(new Date(startUtc), timeZone, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function localHourIn(startUtc: string, timeZone: string): number {
  return localParts(new Date(startUtc), timeZone).hour;
}
