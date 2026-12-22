/**
 * Module intelligence — Home daily briefing and People relationship briefing.
 *
 * Both follow the same rules as the rest of Phase 6: deterministic facts are
 * computed from authorized records here; the model only words the summary,
 * grounded in exactly those facts; nothing is invented; Home never shows
 * fabricated scores — only what the records support.
 */

import { prisma } from "@/lib/server/db";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { logAiUsage } from "./gateway";
import { groundedCompletion } from "./rag";
import type { IntelSource } from "./meeting-intel";
import { accessibleMeetingIds } from "./memory/retrieval";

/* ─── Home daily briefing ─────────────────────────────────────────────────── */

export interface DailyBriefingFacts {
  meetingsToday: { title: string; time: string; kind: string }[];
  unreadConversations: { subject: string; sender: string }[];
  openActions: { title: string; due: string | null; owner: string }[];
  overdueActions: { title: string; due: string | null }[];
  upcomingFollowUps: number;
}

export async function collectDailyFacts(user: { id: string; email: string; name: string; timeZone?: string }) {
  const scope = await accessibleMeetingIds(user);
  const allIds = [...scope.ownIds, ...scope.foreign.keys()];

  const now = new Date();
  const dayStart = new Date(now);
  dayStart.setUTCHours(0, 0, 0, 0);
  const dayEnd = new Date(dayStart.getTime() + 86_400_000);

  const [meetingsToday, unread, openActions, followUps] = await Promise.all([
    prisma.meetingRecord.findMany({
      where: {
        id: { in: allIds },
        status: { not: "cancelled" },
        scheduledStartUtc: { gte: dayStart, lt: dayEnd },
      },
      orderBy: { scheduledStartUtc: "asc" },
      take: 6,
    }),
    prisma.conversation.findMany({
      where: { userId: user.id, folder: "inbox" },
      orderBy: { lastMessageAt: "desc" },
      take: 5,
      select: { subject: true, senderName: true, snippet: true, lastMessageAt: true },
    }),
    prisma.meetingAction.findMany({
      where: {
        meetingRecordId: { in: allIds },
        status: { in: ["proposed", "assigned", "accepted", "blocked"] },
        OR: [{ ownerId: user.id }, { ownerName: user.name }],
      },
      orderBy: { dueAt: "asc" },
      take: 8,
    }),
    prisma.followUp.count({
      where: { userId: user.id, status: { in: ["open", "snoozed"] } },
    }),
  ]);

  const facts: DailyBriefingFacts = {
    meetingsToday: meetingsToday.map((m) => ({
      title: m.title,
      time: m.scheduledStartUtc?.toISOString().slice(11, 16) + " UTC",
      kind: m.meetingKind,
    })),
    unreadConversations: unread.map((c) => ({ subject: c.subject, sender: c.senderName })),
    openActions: openActions.map((a) => ({
      title: a.title,
      due: a.dueAt?.toISOString().slice(0, 10) ?? null,
      owner: a.ownerName || "unassigned",
    })),
    overdueActions: openActions
      .filter((a) => a.dueAt && a.dueAt < now)
      .map((a) => ({ title: a.title, due: a.dueAt!.toISOString().slice(0, 10) })),
    upcomingFollowUps: followUps,
  };
  return facts;
}

export async function generateDailyBriefing(user: { id: string; email: string; name: string }) {
  const facts = await collectDailyFacts(user);
  const sources: IntelSource[] = [];
  let ref = 0;
  const push = (label: string, title: string, excerpt: string) => {
    sources.push({ ref: `S${++ref}`, label, title, date: null, excerpt: excerpt.slice(0, 1200) });
  };

  if (facts.meetingsToday.length) {
    push("Calendar", "Today's meetings",
      facts.meetingsToday.map((m) => `${m.time} — ${m.title} (${m.kind})`).join("\n"));
  }
  if (facts.unreadConversations.length) {
    push("Inbox", "Recent conversations",
      facts.unreadConversations.map((c) => `${c.sender}: ${c.subject}`).join("\n"));
  }
  if (facts.openActions.length) {
    push("Action items", "Your open commitments",
      facts.openActions.map((a) => `${a.due ? `due ${a.due}` : "no due date"} — ${a.title}`).join("\n"));
  }
  if (facts.upcomingFollowUps > 0) {
    push("Follow-ups", "Scheduled follow-ups", `${facts.upcomingFollowUps} follow-up(s) pending`);
  }

  if (sources.length === 0) {
    return { briefing: null, facts, message: "Nothing scheduled, unread, or owed today — a quiet day." };
  }

  const briefing = await groundedCompletion({
    system: `You write the MeetingOS daily briefing: a short, actionable overview of the user's day.

Rules:
- Use ONLY the provided sources; cite them as [S1], [S2] inline.
- Prioritize actionable information: what's next, what's overdue, what needs a reply.
- Maximum ~120 words. No productivity scores, no invented statistics, no generic filler.
- If everything is calm, say so briefly.`,
    question: "Write today's briefing.",
    sources,
  });

  await logAiUsage(user.id, "briefing", { engine: "llm", inputChars: 800, outputChars: briefing.length, durationMs: 0 }).catch(() => {});
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "briefing",
      action: "generate",
      detailJson: JSON.stringify({ meetingsToday: facts.meetingsToday.length, openActions: facts.openActions.length }),
    },
  }).catch(() => {});

  return { briefing, facts, message: null };
}

/* ─── People relationship briefing ────────────────────────────────────────── */

export async function generateRelationshipBriefing(
  user: { id: string; email: string; name: string },
  contactId: string,
) {
  // Phase 8: load the contact with its FULL identity set — the briefing
  // matches every email this person uses, never just the primary address.
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId: user.id },
    include: { identities: { where: { kind: "email" }, select: { value: true } } },
  });
  if (!contact) return { error: "not-found" as const };

  const emails = [contact.emailAddress.toLowerCase(), ...contact.identities.map((i) => i.value)];
  const scope = await accessibleMeetingIds(user);
  const allIds = [...scope.ownIds, ...scope.foreign.keys()];
  const nameLower = contact.name.toLowerCase();

  // Meetings involving this person (any identity email as calendar
  // participant or invitation, or room participant display name).
  const [meetingRecords, events, messages, actions] = await Promise.all([
    prisma.meetingRecord.findMany({
      where: {
        id: { in: allIds },
        OR: [
          { room: { participants: { some: { name: { equals: contact.name } } } } },
          { calendarEvent: { participants: { some: { emailAddress: { in: emails } } } } },
          { invitations: { some: { email: { in: emails } } } },
        ],
      },
      orderBy: { scheduledStartUtc: "desc" },
      take: 5,
      include: { decisions: { take: 5 }, actions: { take: 8 } },
    }),
    prisma.calendarEvent.findMany({
      where: {
        ...ownedEventsWhere(user.id),
        deletedAt: null,
        startUtc: { gte: new Date() },
        participants: { some: { emailAddress: { in: emails } } },
      },
      orderBy: { startUtc: "asc" },
      take: 3,
    }),
    prisma.message.findMany({
      where: { conversation: { userId: user.id }, participants: { some: { emailAddress: { in: emails } } } },
      orderBy: { sentAt: "desc" },
      take: 4,
      select: { bodyPlain: true, sentAt: true, conversation: { select: { subject: true } } },
    }),
    prisma.meetingAction.findMany({
      where: {
        meetingRecordId: { in: allIds },
        status: { in: ["proposed", "assigned", "accepted", "blocked"] },
        OR: [{ ownerName: { equals: contact.name } }, { ownerName: { in: emails } }, { ownerName: { contains: nameLower, mode: "insensitive" } }],
      },
      take: 6,
    }),
  ]);

  const sources: IntelSource[] = [];
  let ref = 0;
  const push = (label: string, title: string, excerpt: string) => {
    sources.push({ ref: `S${++ref}`, label, title, date: null, excerpt: excerpt.slice(0, 1200) });
  };

  for (const m of meetingRecords) {
    push("Meeting", m.title,
      [
        m.scheduledStartUtc ? `When: ${m.scheduledStartUtc.toISOString().slice(0, 10)}` : "",
        m.purpose,
        m.decisions.length ? `Decisions: ${m.decisions.map((d) => `[${d.status}] ${d.title}`).join("; ")}` : "",
        m.actions.length ? `Actions: ${m.actions.map((a) => `[${a.status}${a.ownerName ? ` — ${a.ownerName}` : ""}] ${a.title}`).join("; ")}` : "",
      ].filter(Boolean).join("\n"));
  }
  if (events.length) {
    push("Calendar", "Upcoming events together",
      events.map((e) => `${e.startUtc.toISOString().slice(0, 16).replace("T", " ")} UTC — ${e.title}`).join("\n"));
  }
  if (messages.length) {
    push("Email", "Recent email exchange",
      messages.map((m) => `${m.sentAt.toISOString().slice(0, 10)} — ${m.conversation.subject}: ${m.bodyPlain.slice(0, 220)}`).join("\n"));
  }
  if (actions.length) {
    push("Action items", `Open commitments involving ${contact.name}`,
      actions.map((a) => `${a.ownerName || "unassigned"}${a.dueAt ? ` (due ${a.dueAt.toISOString().slice(0, 10)})` : ""}: ${a.title}`).join("\n"));
  }
  if (contact.notes) {
    push("Contact notes", `Your notes on ${contact.name}`, contact.notes);
  }

  if (sources.length === 0) {
    return {
      error: null,
      briefing: null,
      message: `No meetings, messages, or commitments with ${contact.name} are in your records yet.`,
    };
  }

  const briefing = await groundedCompletion({
    system: `You write a relationship briefing for one contact in MeetingOS.

Rules:
- Use ONLY the provided sources; cite them as [S1], [S2] inline.
- Cover: recent interactions, what was agreed, what each side owes (if recorded), the next scheduled meeting (if any), and a suggested follow-up grounded in the records.
- Never speculate about the person's feelings, intentions, or private characteristics.
- Maximum ~150 words.`,
    question: `Summarize my working relationship with ${contact.name} <${contact.emailAddress}>.`,
    sources,
  });

  await logAiUsage(user.id, "people-brief", { engine: "llm", inputChars: 900, outputChars: briefing.length, durationMs: 0 }).catch(() => {});
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "people-brief",
      action: "generate",
      detailJson: JSON.stringify({ contactId, contactName: contact.name, sources: sources.length }),
    },
  }).catch(() => {});

  return { error: null, briefing, message: null };
}
