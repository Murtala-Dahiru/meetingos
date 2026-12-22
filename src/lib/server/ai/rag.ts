/**
 * RAG pipeline — retrieval-augmented, evidence-based answers.
 *
 * copilotAnswer() is an async generator consumed by the SSE route:
 *   conversation → sources → delta* → done | error
 *
 * Guarantees enforced here (not by the model):
 *  - the question's context (e.g. "inside meeting X") is AUTHORIZED before it
 *    influences retrieval — context is a hint, never an access grant;
 *  - every source block sent to the model was re-checked against live access
 *    rules seconds earlier;
 *  - degradation is honest: no provider → explicit unavailable event; budget
 *    exhausted → explicit event; no sources → the prompt tells the model to
 *    say so.
 */

import { prisma } from "@/lib/server/db";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { isActiveOrganizer } from "@/lib/server/tenant";
import { aiAvailable, assertAiBudget, logAiUsage, runLlm, streamLlm } from "./gateway";
import {
  COPILOT_SYSTEM,
  PLAN_SYSTEM,
  SOURCE_LABELS,
  buildGroundedUserPrompt,
} from "./prompts";
import { hybridSearch, type SourceHit } from "./memory/retrieval";
import { drainIndexJobs, enqueueIndexJob } from "./memory/indexer";
import type { MemorySourceType } from "./memory/sources";

export interface CitationSource {
  ref: string;
  sourceType: MemorySourceType;
  sourceId: string;
  /** Meeting the source belongs to (for safe-action scoping), when applicable. */
  meetingRecordId?: string | null;
  label: string;
  title: string;
  dateIso: string | null;
  excerpt: string;
  url: string;
  via: "structured" | "lexical";
  meta: Record<string, unknown>;
}

export type CopilotEvent =
  | { type: "conversation"; conversationId: string }
  | { type: "sources"; sources: CitationSource[] }
  | { type: "delta"; text: string }
  | { type: "done"; engine: "llm"; durationMs: number; answer: string; messageId: string }
  | { type: "error"; code: "ai-unavailable" | "budget-exhausted" | "provider-error"; message: string };

export interface CopilotRequest {
  question: string;
  contextType: "global" | "home" | "inbox" | "calendar" | "meetings" | "people" | "meeting";
  contextId?: string | null;
  conversationId?: string | null;
  history?: { role: string; content: string }[];
}

interface Prefs {
  responseLength: string;
}

/* ─── Memory freshness (bounded, never blocks long) ────────────────────────── */

export async function ensureMemoryFresh(userId: string): Promise<void> {
  const prefs = await prisma.aiPreference.findUnique({ where: { userId }, select: { memoryEnabled: true } });
  if (prefs && !prefs.memoryEnabled) return; // master switch off — no indexing
  const [total, pending] = await Promise.all([
    prisma.aiMemoryDoc.count({ where: { ownerId: userId, status: "ok" } }),
    prisma.aiIndexJob.count({ where: { ownerId: userId, status: { in: ["pending", "running"] } } }),
  ]);
  if (total === 0) {
    // First use: build the index inline so the first answer is grounded.
    await enqueueIndexJob(userId, "full");
    await drainIndexJobs(1, userId);
    return;
  }
  if (pending > 0) {
    await drainIndexJobs(2, userId);
  }
}

/** The memory master switch — when off, retrieval returns nothing. */
export async function memoryEnabledFor(userId: string): Promise<boolean> {
  const prefs = await prisma.aiPreference.findUnique({ where: { userId }, select: { memoryEnabled: true } });
  return prefs?.memoryEnabled ?? true;
}

/* ─── Full content loading (bounded, access re-checked) ────────────────────── */

const CONTENT_BUDGET = 1600;

async function loadSourceContent(hit: SourceHit): Promise<string> {
  try {
    switch (hit.sourceType) {
      case "decision": {
        const d = await prisma.meetingDecision.findUnique({ where: { id: hit.sourceId } });
        if (!d) return "";
        return [
          `Decision "${d.title}" — status: ${d.status}${d.visibility === "internal" ? " (internal)" : ""}`,
          d.description, d.rationale ? `Rationale: ${d.rationale}` : "",
          d.ownerName ? `Owner: ${d.ownerName}` : "",
          d.decidedAt ? `Decided: ${d.decidedAt.toISOString()}` : "",
          d.outcome ? `Outcome: ${d.outcome}` : "",
        ].filter(Boolean).join("\n").slice(0, CONTENT_BUDGET);
      }
      case "action": {
        const a = await prisma.meetingAction.findUnique({ where: { id: hit.sourceId } });
        if (!a) return "";
        return [
          `Action "${a.title}" — status: ${a.status}`,
          a.description,
          a.ownerName ? `Owner: ${a.ownerName}` : "Owner: unassigned",
          a.dueAt ? `Due: ${a.dueAt.toISOString()}` : "",
          a.source === "assistant" ? "Proposed by assistant (needs acceptance)" : "",
        ].filter(Boolean).join("\n").slice(0, CONTENT_BUDGET);
      }
      case "meeting": {
        const m = await prisma.meetingRecord.findUnique({
          where: { id: hit.sourceId },
          include: { room: { select: { participants: { select: { name: true, role: true } } } } },
        });
        if (!m) return "";
        return [
          `Meeting "${m.title}" — ${m.meetingKind}, status ${m.status}`,
          m.purpose,
          m.scheduledStartUtc ? `Scheduled: ${m.scheduledStartUtc.toISOString()}` : "No scheduled time",
          m.room?.participants.length ? `Participants: ${m.room.participants.map((p) => `${p.name} (${p.role})`).join(", ")}` : "",
          m.agendaJson !== "[]" ? `Agenda: ${m.agendaJson.slice(0, 400)}` : "No agenda",
        ].filter(Boolean).join("\n").slice(0, CONTENT_BUDGET);
      }
      case "message": {
        const msg = await prisma.message.findUnique({
          where: { id: hit.sourceId },
          include: { conversation: { select: { subject: true } }, participants: { where: { role: "from" }, take: 1, select: { name: true } } },
        });
        if (!msg) return "";
        return [
          `Email in conversation "${msg.conversation.subject}"`,
          `From: ${msg.participants[0]?.name ?? "unknown"}`,
          `Sent: ${msg.sentAt.toISOString()}`,
          msg.bodyPlain.slice(0, CONTENT_BUDGET),
        ].join("\n");
      }
      case "event": {
        const e = await prisma.calendarEvent.findUnique({ where: { id: hit.sourceId } });
        if (!e) return "";
        return [
          `Calendar event "${e.title}" — ${e.meetingKind}`,
          `${e.startUtc.toISOString()} → ${e.endUtc.toISOString()}`,
          e.location ? `Location: ${e.location}` : "",
          e.description,
        ].filter(Boolean).join("\n").slice(0, CONTENT_BUDGET);
      }
      case "note": {
        const doc = await prisma.meetingNoteDoc.findUnique({
          where: { id: hit.sourceId },
          include: { blocks: { where: { deletedAt: null }, orderBy: { position: "asc" } } },
        });
        if (!doc) return "";
        return doc.blocks.map((b) => b.text).filter(Boolean).join("\n").slice(0, CONTENT_BUDGET);
      }
      case "transcript": {
        const room = await prisma.meetingRoom.findUnique({
          where: { meetingRecordId: hit.sourceId },
          select: { transcripts: { orderBy: { offsetMs: "asc" } } },
        });
        if (!room) return "";
        const text = room.transcripts.map((t) => t.text).join(" ");
        return `Transcript (no speaker attribution):\n${text.slice(0, CONTENT_BUDGET)}`;
      }
      case "contact": {
        const c = await prisma.contact.findUnique({ where: { id: hit.sourceId } });
        if (!c) return "";
        return [
          `Contact ${c.name} <${c.emailAddress}>`,
          c.title ? `Title: ${c.title}` : "",
          c.organization ? `Organization: ${c.organization}` : "",
          c.notes ?? "",
        ].filter(Boolean).join("\n").slice(0, CONTENT_BUDGET);
      }
      default:
        return hit.excerpt;
    }
  } catch {
    return hit.excerpt;
  }
}

/* ─── Context authorization ────────────────────────────────────────────────── */

async function authorizedMeetingContext(
  user: { id: string; email: string },
  contextId: string,
): Promise<string | null> {
  const record = await prisma.meetingRecord.findUnique({
    where: { id: contextId },
    select: { userId: true, organizationId: true, title: true },
  });
  if (!record) return null;
  if (await isActiveOrganizer(user.id, record)) return record.title;
  const participant = await prisma.meetingParticipant.findFirst({
    where: { meetingRoom: { meetingRecordId: contextId }, userId: user.id, removedAt: null },
    select: { id: true },
  });
  if (participant) return record.title;
  const invitation = await prisma.meetingInvitation.findFirst({
    where: { meetingRecordId: contextId, email: user.email, status: { in: ["pending", "accepted"] } },
    select: { id: true },
  });
  return invitation ? record.title : null;
}

/**
 * People context (Phase 8): when the Copilot opens with a specific contact,
 * ownership is verified (contacts are user-owned) and a factual dossier is
 * assembled from authorized sources — identities, affiliations, upcoming
 * meeting, open commitments, recent activity. The dossier becomes a numbered
 * source like any other, so every claim about the person stays citable and
 * the evidence contract holds. Never a personality profile.
 */
async function authorizedContactContext(
  user: { id: string; email: string; name: string },
  contextId: string,
): Promise<{ contactId: string; name: string; dossier: string } | null> {
  const contact = await prisma.contact.findFirst({
    where: { id: contextId, userId: user.id, mergedIntoId: null },
    include: {
      identities: { where: { kind: "email" }, select: { value: true } },
      affiliations: { include: { organization: { select: { name: true } } }, orderBy: [{ isPrimary: "desc" }] },
    },
  });
  if (!contact) return null;

  const emails = [...new Set([contact.emailAddress.toLowerCase(), ...contact.identities.map((i) => i.value)])];
  const now = new Date();

  const [nextEvent, openFollowUps, recentMessages, upcomingInvitations] = await Promise.all([
    prisma.eventParticipant.findFirst({
      where: {
        OR: [{ contactId: contact.id }, { emailAddress: { in: emails } }],
        event: { ...ownedEventsWhere(user.id), deletedAt: null, status: "confirmed", startUtc: { gte: now } },
      },
      orderBy: { event: { startUtc: "asc" } },
      select: { event: { select: { title: true, startUtc: true } } },
    }),
    prisma.followUp.findMany({
      where: { userId: user.id, contactId: contact.id, status: { in: ["open", "snoozed"] } },
      orderBy: { dueAt: { sort: "asc", nulls: "last" } },
      take: 4,
    }),
    prisma.message.findMany({
      where: { conversation: { userId: user.id }, participants: { some: { emailAddress: { in: emails } } } },
      orderBy: { sentAt: "desc" },
      take: 3,
      select: { sentAt: true, bodyPlain: true, conversation: { select: { subject: true } } },
    }),
    prisma.meetingInvitation.findMany({
      where: { meetingRecord: { userId: user.id }, email: { in: emails }, status: "pending" },
      select: { meetingRecord: { select: { title: true, scheduledStartUtc: true } } },
      take: 3,
    }),
  ]);

  const orgLines = contact.affiliations
    .map((a) => `- ${a.organization.name}: ${a.title || "role not recorded"} (${a.endDate ? "former" : "current"}${a.isPrimary ? ", primary" : ""})`)
    .slice(0, 4);

  const lines = [
    `CONTACT: ${contact.name}`,
    `Emails: ${emails.join(", ")}`,
    ...(orgLines.length ? ["Affiliations:", ...orgLines] : []),
    ...(nextEvent
      ? [`Next scheduled event together: "${nextEvent.event.title}" at ${nextEvent.event.startUtc.toISOString()} (confirmed calendar record)`]
      : ["Next scheduled event together: none found in the calendar"]),
    ...(openFollowUps.length
      ? [
          "Open follow-ups (the user's own records):",
          ...openFollowUps.map((f) => `- ${f.title}${f.dueAt ? ` (due ${f.dueAt.toISOString().slice(0, 10)})` : ""}`),
        ]
      : ["Open follow-ups: none"]),
    ...(recentMessages.length
      ? [
          "Most recent email exchanges (authorized from the user's inbox):",
          ...recentMessages.map(
            (m) => `- ${m.sentAt.toISOString().slice(0, 10)} "${m.conversation.subject}": ${m.bodyPlain.slice(0, 200).replace(/\s+/g, " ")}`,
          ),
        ]
      : ["Recent email exchanges: none found"]),
    ...(upcomingInvitations.length
      ? ["Pending meeting invitations sent to this person:", ...upcomingInvitations.map((i) => `- "${i.meetingRecord.title}"${i.meetingRecord.scheduledStartUtc ? ` at ${i.meetingRecord.scheduledStartUtc.toISOString()}` : ""}`)]
      : []),
    "These are the confirmed facts about this contact from the user's own records.",
  ];

  return { contactId: contact.id, name: contact.name, dossier: lines.join("\n") };
}

/* ─── Query planning (only when lexical retrieval comes up thin) ───────────── */

async function planQuery(
  question: string,
  today: string,
): Promise<{ terms: string[]; sourceTypes?: string[] } | null> {
  try {
    const result = await runLlm({
      system: PLAN_SYSTEM,
      user: `Today is ${today}.\nQuestion: ${question}`,
      timeoutMs: 12_000,
    });
    const json = JSON.parse(result.text.trim().replace(/^```(?:json)?/m, "").replace(/```$/m, ""));
    if (!Array.isArray(json.terms)) return null;
    return {
      terms: json.terms.filter((t: unknown) => typeof t === "string").slice(0, 6),
      sourceTypes: Array.isArray(json.sourceTypes) ? json.sourceTypes : undefined,
    };
  } catch {
    return null;
  }
}

/* ─── Copilot answer pipeline ──────────────────────────────────────────────── */

export async function* copilotAnswer(
  user: { id: string; email: string; name: string },
  prefs: Prefs,
  request: CopilotRequest,
  signal?: AbortSignal,
): AsyncGenerator<CopilotEvent, void, unknown> {
  const question = request.question.trim().slice(0, 2000);
  if (!question) {
    yield { type: "error", code: "provider-error", message: "Empty question." };
    return;
  }

  if (!(await aiAvailable())) {
    yield {
      type: "error",
      code: "ai-unavailable",
      message: "The AI provider is not configured on this server, so the Copilot cannot answer. Other features keep working.",
    };
    return;
  }
  try {
    await assertAiBudget(user.id);
  } catch (error) {
    yield {
      type: "error",
      code: "budget-exhausted",
      message: error instanceof Error ? error.message : "Daily AI limit reached.",
    };
    return;
  }

  // Authorize the context (a hint for retrieval, never an access grant).
  let contextLabel: string | null = null;
  let meetingScopeId: string | null = null;
  let contactDossier: { ref: string; label: string; title: string; date: string | null; excerpt: string } | null = null;
  let peopleContextContactId: string | null = null;
  if (request.contextType === "meeting" && request.contextId) {
    const title = await authorizedMeetingContext(user, request.contextId);
    if (title) {
      contextLabel = `the meeting "${title}"`;
      meetingScopeId = request.contextId;
    }
  } else if (request.contextType === "people" && request.contextId) {
    const dossier = await authorizedContactContext(user, request.contextId);
    if (dossier) {
      contextLabel = `the relationship with ${dossier.name}`;
      peopleContextContactId = dossier.contactId;
      contactDossier = {
        ref: "S0",
        label: "Contact profile",
        title: `Contact: ${dossier.name}`,
        date: null,
        excerpt: dossier.dossier,
      };
    } else {
      contextLabel = "the People directory";
    }
  } else if (request.contextType !== "global") {
    contextLabel = { home: "the Home overview", inbox: "the Inbox", calendar: "the Calendar", meetings: "the Meetings hub", people: "the People directory", meeting: "a meeting" }[request.contextType] ?? null;
  }

  // Master switch: memory off → no freshness work AND no retrieval. The
  // prompt then tells the model nothing was found (honest degradation).
  const memoryOn = await memoryEnabledFor(user.id);
  if (memoryOn) {
    await ensureMemoryFresh(user.id).catch(() => {});
  }

  // Retrieval: hybrid first; plan only when it comes up thin.
  let hits = memoryOn
    ? await hybridSearch(user, {
        query: question,
        meetingRecordId: meetingScopeId ?? undefined,
        limit: prefs.responseLength === "detailed" ? 10 : 8,
      })
    : [];
  if (memoryOn && hits.length < 3) {
    const today = new Date().toISOString().slice(0, 10);
    const plan = await planQuery(question, today).catch(() => null);
    if (plan && plan.terms.length > 0) {
      const extra = await hybridSearch(user, {
        query: plan.terms.join(" "),
        sourceTypes: plan.sourceTypes as MemorySourceType[] | undefined,
        meetingRecordId: meetingScopeId ?? undefined,
        limit: 6,
      });
      const seen = new Set(hits.map((h) => `${h.sourceType}:${h.sourceId}`));
      hits = [...hits, ...extra.filter((h) => !seen.has(`${h.sourceType}:${h.sourceId}`))];
    }
  }

  // Context meeting always contributes its own workspace records.
  if (memoryOn && meetingScopeId && !hits.some((h) => h.meetingRecordId === meetingScopeId)) {
    const scoped = await hybridSearch(user, { query: question, meetingRecordId: meetingScopeId, limit: 3 });
    hits = [...hits, ...scoped];
  }

  // The contact dossier participates as a first-class source (people context).
  if (contactDossier) {
    const dossierHit: SourceHit = {
      sourceType: "contact",
      sourceId: peopleContextContactId!,
      meetingRecordId: null,
      title: contactDossier.title,
      excerpt: contactDossier.excerpt,
      dateIso: null,
      score: 100,
      via: "structured",
      url: `/people/${peopleContextContactId}`,
      meta: {},
    };
    hits = [dossierHit, ...hits];
  }

  const citations: CitationSource[] = hits.map((hit, i) => ({
    ref: `S${i + 1}`,
    sourceType: hit.sourceType,
    sourceId: hit.sourceId,
    meetingRecordId: hit.meetingRecordId,
    label: SOURCE_LABELS[hit.sourceType] ?? hit.sourceType,
    title: hit.title,
    dateIso: hit.dateIso,
    excerpt: hit.excerpt,
    url: hit.url,
    via: hit.via,
    meta: hit.meta,
  }));

  // Load fuller content for the model (each access re-checked inside retrieval).
  const grounded = await Promise.all(
    hits.slice(0, 8).map(async (hit, i) => ({
      ref: `S${i + 1}`,
      label: SOURCE_LABELS[hit.sourceType] ?? hit.sourceType,
      title: hit.title,
      date: hit.dateIso ? hit.dateIso.slice(0, 10) : null,
      excerpt: (await loadSourceContent(hit)) || hit.excerpt,
    })),
  );

  // Persist the conversation + user turn.
  let conversationId = request.conversationId ?? null;
  if (conversationId) {
    const exists = await prisma.aiConversation.findFirst({
      where: { id: conversationId, userId: user.id },
      select: { id: true },
    });
    if (!exists) conversationId = null;
  }
  if (!conversationId) {
    const created = await prisma.aiConversation.create({
      data: {
        userId: user.id,
        title: question.length > 60 ? question.slice(0, 57) + "…" : question,
        contextType: request.contextType,
        contextId: request.contextId ?? null,
      },
    });
    conversationId = created.id;
  } else {
    await prisma.aiConversation.update({
      where: { id: conversationId },
      data: { updatedAt: new Date(), contextType: request.contextType, contextId: request.contextId ?? null },
    });
  }
  await prisma.aiMessage.create({
    data: { conversationId, role: "user", content: question },
  });
  yield { type: "conversation", conversationId };
  yield { type: "sources", sources: citations };

  // Generate.
  const started = Date.now();
  const today = new Date().toISOString().slice(0, 10);
  const prompt = buildGroundedUserPrompt({
    today,
    question,
    contextLabel,
    sources: grounded,
    history: request.history ?? [],
  });

  let answer = "";
  try {
    for await (const delta of streamLlm({ system: COPILOT_SYSTEM, user: prompt }, signal)) {
      answer += delta;
      yield { type: "delta", text: delta };
    }
  } catch (error) {
    if ((error as Error).name === "AbortError") {
      // Cancelled by the user — keep the partial answer, marked below.
      if (answer) {
        await persistAssistantMessage(conversationId, answer, citations, "llm", Date.now() - started);
      }
      return;
    }
    yield {
      type: "error",
      code: "provider-error",
      message: "The AI service failed to answer. Please try again.",
    };
    return;
  }

  const durationMs = Date.now() - started;
  const messageId = await persistAssistantMessage(conversationId, answer, citations, "llm", durationMs);
  await logAiUsage(user.id, "copilot", {
    engine: "llm",
    inputChars: prompt.length,
    outputChars: answer.length,
    durationMs,
  });
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "copilot",
      action: "answer",
      detailJson: JSON.stringify({
        conversationId,
        questionLength: question.length,
        sources: citations.map((c) => ({ ref: c.ref, type: c.sourceType, title: c.title, via: c.via })),
      }),
    },
  });
  yield { type: "done", engine: "llm", durationMs, answer, messageId };
}

async function persistAssistantMessage(
  conversationId: string,
  answer: string,
  citations: CitationSource[],
  engine: string,
  durationMs: number,
): Promise<string> {
  if (!answer.trim()) return "";
  const message = await prisma.aiMessage.create({
    data: {
      conversationId,
      role: "assistant",
      content: answer,
      citationsJson: JSON.stringify(citations),
      contextJson: JSON.stringify({ sourceCount: citations.length }),
      engine,
      durationMs,
    },
    select: { id: true },
  });
  await prisma.aiConversation.update({ where: { id: conversationId }, data: { updatedAt: new Date() } });
  return message.id;
}

/* ─── Non-streaming grounded generation (briefs, summaries, catch-ups) ─────── */

export async function groundedCompletion(params: {
  system: string;
  question: string;
  sources: { ref: string; label: string; title: string; date: string | null; excerpt: string }[];
  contextLabel?: string | null;
  today?: string;
}): Promise<string> {
  const prompt = buildGroundedUserPrompt({
    today: params.today ?? new Date().toISOString().slice(0, 10),
    question: params.question,
    contextLabel: params.contextLabel ?? null,
    sources: params.sources,
    history: [],
  });
  const result = await runLlm({ system: params.system, user: prompt, timeoutMs: 45_000 });
  return result.text;
}
