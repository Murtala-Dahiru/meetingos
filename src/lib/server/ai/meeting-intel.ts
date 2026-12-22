/**
 * Meeting intelligence — preparation briefs, live catch-up, deterministic
 * readiness/suggestion signals, and post-meeting summaries.
 *
 * Design rules (Phase 6 spec, Parts 6–8):
 *  - Passport continuity: briefs read the SAME canonical records the Meeting
 *    Passport reads (series occurrences, decisions, actions, outcomes) — no
 *    competing memory system.
 *  - Readiness checks and live suggestions are COMPUTED from records, not
 *    model-invented; the model only words the briefs/summaries.
 *  - Access ladder: organizer / admitted participant / invited member see the
 *    intelligence panel; guests (signed-out) get an honest sign-in notice.
 *    Series history follows the same guest restriction as the Passport.
 *  - Summaries persist as MeetingArtifact rows (typed AI outputs, Phase 4
 *    model) — clearly labeled interpretations, never canonical facts.
 */

import { prisma } from "@/lib/server/db";
import { isActiveOrganizer } from "@/lib/server/tenant";
import { logAiUsage } from "./gateway";
import { BRIEF_SYSTEM, CATCHUP_SYSTEM, SUMMARY_SYSTEM, SOURCE_LABELS } from "./prompts";
import { groundedCompletion } from "./rag";
import type { CitationSource } from "./rag";
import { canSeeMeeting } from "./memory/access";

export interface IntelSource {
  ref: string;
  label: string;
  title: string;
  date: string | null;
  excerpt: string;
}

export interface ReadinessCheck {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface IntelSuggestion {
  id: string;
  kind: "open-question" | "decision-pending" | "action-unowned" | "agenda-overtime" | "related-decision";
  text: string;
}

async function artifact(roomId: string | null, kind: string) {
  if (!roomId) return null;
  return prisma.meetingArtifact.findFirst({
    where: { meetingRoomId: roomId, kind },
    orderBy: { updatedAt: "desc" },
  });
}

/* ─── Deterministic signals (no LLM) ──────────────────────────────────────── */

export async function loadMeetingIntel(
  user: { id: string; email: string; name: string },
  meetingRecordId: string,
) {
  const access = await canSeeMeeting(user, meetingRecordId);
  if (!access.allowed) return { error: "forbidden" as const };

  const record = await prisma.meetingRecord.findUniqueOrThrow({
    where: { id: meetingRecordId },
    include: {
      series: true,
      room: { select: { id: true, status: true } },
      agendaItems: true,
      documents: true,
      decisions: true,
      actions: true,
      questions: { where: { status: "open" } },
      workspace: true,
    },
  });

  const isOrganizer = await isActiveOrganizer(user.id, record);
  const isGuest = access.role === "guest";

  // Readiness (preparation gaps) — computed, never invented.
  const hasAgenda = record.agendaItems.length > 0;
  const hasDocuments = record.documents.length > 0;
  const unassignedActions = record.actions.filter(
    (a) => !a.ownerId && !a.ownerName && a.status !== "completed" && a.status !== "cancelled",
  );
  const pendingDecisions = record.decisions.filter(
    (d) => d.status === "proposed" || d.status === "pending-approval" || d.status === "under-discussion",
  );
  const overdueActions = record.actions.filter(
    (a) => a.dueAt && a.dueAt < new Date() && a.status !== "completed" && a.status !== "cancelled",
  );
  const readiness: ReadinessCheck[] = [
    { id: "agenda", label: "Agenda prepared", ok: hasAgenda, detail: hasAgenda ? `${record.agendaItems.length} items` : "No agenda items yet" },
    { id: "documents", label: "Supporting documents attached", ok: hasDocuments, detail: hasDocuments ? `${record.documents.length} document(s)` : "No documents attached" },
    { id: "decisions", label: "No decisions left pending", ok: pendingDecisions.length === 0, detail: pendingDecisions.length === 0 ? "All decisions resolved" : `${pendingDecisions.length} pending decision(s)` },
    { id: "owners", label: "All actions have owners", ok: unassignedActions.length === 0, detail: unassignedActions.length === 0 ? "Every action has an owner" : `${unassignedActions.length} action(s) without an owner` },
    { id: "followups", label: "No overdue follow-ups", ok: overdueActions.length === 0, detail: overdueActions.length === 0 ? "Nothing overdue" : `${overdueActions.length} overdue action(s)` },
  ];

  // Live suggestions — computed from current state.
  const suggestions: IntelSuggestion[] = [];
  for (const q of record.questions.slice(0, 3)) {
    suggestions.push({ id: `q-${q.id}`, kind: "open-question", text: `Open question from ${q.authorName}: “${q.text}”` });
  }
  for (const d of pendingDecisions.slice(0, 3)) {
    suggestions.push({ id: `d-${d.id}`, kind: "decision-pending", text: `Decision awaiting confirmation: “${d.title}”` });
  }
  for (const a of unassignedActions.slice(0, 3)) {
    suggestions.push({ id: `a-${a.id}`, kind: "action-unowned", text: `Action without an owner: “${a.title}”` });
  }
  const activeAgenda = record.agendaItems.find((a) => a.status === "active");
  if (activeAgenda?.timeAllocationMin && record.workspace) {
    const timer = safeJson(record.workspace.timerJson) as { startedAtMs?: number; running?: boolean; kind?: string };
    if (timer?.running && timer.startedAtMs) {
      const elapsedMin = (Date.now() - timer.startedAtMs) / 60_000;
      if (elapsedMin > activeAgenda.timeAllocationMin) {
        suggestions.push({
          id: `t-${activeAgenda.id}`,
          kind: "agenda-overtime",
          text: `“${activeAgenda.title}” is running over its ${activeAgenda.timeAllocationMin}-minute allocation (${Math.round(elapsedMin)} min so far)`,
        });
      }
    }
  }
  // Related approved decisions from the series (previous occurrences).
  if (record.seriesId && !isGuest) {
    const previous = await prisma.meetingDecision.findMany({
      where: {
        meetingRecord: { seriesId: record.seriesId, id: { not: record.id } },
        status: "approved",
      },
      orderBy: { decidedAt: "desc" },
      take: 2,
    });
    for (const d of previous) {
      suggestions.push({ id: `rd-${d.id}`, kind: "related-decision", text: `Previously decided in this series: “${d.title}”` });
    }
  }

  const [briefArtifact, summaryArtifact] = await Promise.all([
    artifact(record.room?.id ?? null, "brief"),
    artifact(record.room?.id ?? null, "summary"),
  ]);

  return {
    error: null,
    meeting: {
      id: record.id,
      title: record.title,
      status: record.status,
      kind: record.meetingKind,
      scheduledStartUtc: record.scheduledStartUtc?.toISOString() ?? null,
      seriesTitle: record.series?.title ?? null,
      isLive: record.room?.status === "active",
    },
    readiness,
    suggestions: suggestions.slice(0, 5),
    transcriptAvailable:
      (await prisma.meetingTranscript.count({ where: { meetingRoom: { meetingRecordId: record.id } } })) > 0,
    brief: briefArtifact ? (safeJson(briefArtifact.contentJson) as { text?: string }) : null,
    summary: summaryArtifact ? (safeJson(summaryArtifact.contentJson) as { text?: string }) : null,
    canUseAi: true,
    role: access.role,
    isOrganizer,
  };
}

/* ─── Source collection for grounded generation ───────────────────────────── */

async function loadRecord(meetingRecordId: string) {
  return prisma.meetingRecord.findUniqueOrThrow({
    where: { id: meetingRecordId },
    include: {
      series: true,
      agendaItems: { orderBy: { position: "asc" } },
      documents: true,
      decisions: true,
      actions: true,
      questions: true,
      noteDocs: { include: { blocks: { where: { deletedAt: null }, orderBy: { position: "asc" } } } },
      outcome: true,
      room: { include: { transcripts: { orderBy: { offsetMs: "asc" } }, participants: true } },
    },
  });
}

import type { Prisma } from "@prisma/client";

type FullMeetingRecord = Prisma.MeetingRecordGetPayload<{
  include: {
    series: true;
    agendaItems: true;
    documents: true;
    decisions: true;
    actions: true;
    questions: true;
    noteDocs: { include: { blocks: true } };
    outcome: true;
    room: { include: { transcripts: true; participants: true } };
  };
}>;

async function collectBriefSources(
  user: { id: string; email: string; name: string },
  record: FullMeetingRecord,
  isGuest: boolean,
): Promise<IntelSource[]> {
  const sources: IntelSource[] = [];
  let ref = 0;
  const push = (label: string, title: string, date: Date | null, excerpt: string) => {
    sources.push({ ref: `S${++ref}`, label, title, date: date ? date.toISOString().slice(0, 10) : null, excerpt: excerpt.slice(0, 1400) });
  };

  // The meeting itself.
  push("Meeting", record.title, record.scheduledStartUtc,
    `Purpose: ${record.purpose || "(none stated)"}\nStatus: ${record.status}\nAgenda: ${record.agendaItems.map((a) => a.title).join("; ") || "(no agenda)"}`);

  // Series history — previous occurrences with their decisions, actions, outcomes.
  if (record.seriesId && !isGuest) {
    const previousMeetings = await prisma.meetingRecord.findMany({
      where: { seriesId: record.seriesId, organizationId: record.organizationId, id: { not: record.id } },
      orderBy: { scheduledStartUtc: "desc" },
      take: 3,
      include: { decisions: true, actions: true, outcome: true, questions: { where: { status: "open" } } },
    });
    for (const prev of previousMeetings) {
      const lines = [
        `Previous occurrence (${prev.scheduledStartUtc?.toISOString().slice(0, 10) ?? "unscheduled"}): ${prev.title}`,
        prev.outcome?.summary ? `Outcome summary: ${prev.outcome.summary}` : "",
        prev.decisions.length ? `Decisions: ${prev.decisions.map((d) => `[${d.status}] ${d.title}`).join("; ")}` : "",
        prev.actions.length ? `Actions: ${prev.actions.map((a) => `[${a.status}${a.ownerName ? ` — ${a.ownerName}` : ""}${a.dueAt ? ` due ${a.dueAt.toISOString().slice(0, 10)}` : ""}] ${a.title}`).join("; ")}` : "",
        prev.questions.length ? `Open questions: ${prev.questions.map((q) => q.text).join("; ")}` : "",
      ].filter(Boolean);
      push("Meeting (previous in series)", prev.title, prev.scheduledStartUtc, lines.join("\n"));
    }
  }

  // Current open items (carry-over focus).
  const openActions = record.actions.filter((a) => a.status !== "completed" && a.status !== "cancelled");
  if (openActions.length) {
    push("Action items", `Open actions — ${record.title}`, record.updatedAt,
      openActions.map((a) => `[${a.status}${a.ownerName ? ` — ${a.ownerName}` : " — unassigned"}${a.dueAt ? ` due ${a.dueAt.toISOString().slice(0, 10)}` : ""}] ${a.title}: ${a.description}`).join("\n"));
  }
  const openDecisions = record.decisions.filter((d) => d.status !== "approved" && d.status !== "rejected");
  if (openDecisions.length) {
    push("Decision records", `Unresolved decisions — ${record.title}`, record.updatedAt,
      openDecisions.map((d) => `[${d.status}] ${d.title}: ${d.description}`).join("\n"));
  }
  if (record.documents.length) {
    push("Documents", `Documents — ${record.title}`, record.updatedAt,
      record.documents.map((d) => `${d.name} (${d.kind}${d.uploaderName ? `, shared by ${d.uploaderName}` : ""})`).join("\n"));
  }

  // Related inbox conversations (lexical search over the user's memory).
  const { hybridSearch } = await import("./memory/retrieval");
  const related = await hybridSearch(user, { query: record.title, sourceTypes: ["message", "contact"], limit: 4 });
  for (const hit of related) {
    push(SOURCE_LABELS[hit.sourceType] ?? hit.sourceType, hit.title, hit.dateIso ? new Date(hit.dateIso) : null, hit.excerpt);
  }

  return sources.slice(0, 10);
}

/* ─── Preparation brief ───────────────────────────────────────────────────── */

export async function buildBrief(user: { id: string; email: string; name: string }, meetingRecordId: string) {
  const access = await canSeeMeeting(user, meetingRecordId);
  if (!access.allowed) return { error: "forbidden" as const };

  const record = await loadRecord(meetingRecordId);
  const sources = await collectBriefSources(user, record, access.role === "guest");

  const prefs = await prisma.aiPreference.findUnique({ where: { userId: user.id } });
  const styleHint =
    prefs?.briefingStyle === "narrative" ? "Write flowing short paragraphs instead of bullets where natural." :
    prefs?.briefingStyle === "hybrid" ? "Mix short bullets with one-sentence context lines." : "";

  const text = await groundedCompletion({
    system: BRIEF_SYSTEM + (styleHint ? `\n\nStyle: ${styleHint}` : ""),
    question: `Prepare me for the meeting “${record.title}”.`,
    sources,
    contextLabel: `preparation for "${record.title}"`,
  });

  const citations: CitationSource[] = sources.map((s) => ({
    ref: s.ref,
    sourceType: "meeting" as const,
    sourceId: meetingRecordId,
    label: s.label,
    title: s.title,
    dateIso: s.date,
    excerpt: s.excerpt.slice(0, 260),
    url: `/meetings/${meetingRecordId}`,
    via: "structured" as const,
    meta: { kind: s.label },
  }));

  // Persist as the meeting's brief artifact (typed AI output).
  if (record.room) {
    const existing = await artifact(record.room.id, "brief");
    const contentJson = JSON.stringify({ text, sources: citations });
    if (existing) {
      await prisma.meetingArtifact.update({
        where: { id: existing.id },
        data: { status: "ready", contentJson, updatedAt: new Date() },
      });
    } else {
      await prisma.meetingArtifact.create({
        data: { meetingRoomId: record.room.id, kind: "brief", status: "ready", contentJson },
      });
    }
  }

  await logAiUsage(user.id, "brief", { engine: "llm", inputChars: sources.length * 300, outputChars: text.length, durationMs: 0 }).catch(() => {});
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "brief",
      action: "generate",
      detailJson: JSON.stringify({ meetingRecordId, title: record.title, sources: sources.length }),
    },
  }).catch(() => {});

  return { error: null, brief: text, sources: citations };
}

/* ─── Live catch-up ───────────────────────────────────────────────────────── */

export async function buildCatchup(user: { id: string; email: string; name: string }, meetingRecordId: string) {
  const access = await canSeeMeeting(user, meetingRecordId);
  if (!access.allowed) return { error: "forbidden" as const };

  const record = await loadRecord(meetingRecordId);
  const sources: IntelSource[] = [];
  let ref = 0;
  const push = (label: string, title: string, excerpt: string) => {
    sources.push({ ref: `S${++ref}`, label, title, date: null, excerpt: excerpt.slice(0, 1400) });
  };

  const doneAgenda = record.agendaItems.filter((a) => a.status === "done");
  if (doneAgenda.length) {
    push("Agenda progress", `Topics covered so far — ${record.title}`,
      doneAgenda.map((a) => `${a.title}${a.notes ? ` — ${a.notes}` : ""}`).join("\n"));
  }
  const approved = record.decisions.filter((d) => d.status === "approved");
  if (approved.length) {
    push("Decision records", "Confirmed decisions",
      approved.map((d) => `${d.title}${d.outcome ? ` — ${d.outcome}` : ""}`).join("\n"));
  }
  const proposed = record.decisions.filter((d) => d.status !== "approved" && d.status !== "rejected");
  if (proposed.length) {
    push("Decision records", "Proposed decisions (not yet confirmed)",
      proposed.map((d) => `[${d.status}] ${d.title}`).join("\n"));
  }
  const openActions = record.actions.filter((a) => a.status !== "completed" && a.status !== "cancelled");
  if (openActions.length) {
    push("Action items", "Actions so far",
      openActions.map((a) => `[${a.status}${a.ownerName ? ` — ${a.ownerName}` : ""}] ${a.title}`).join("\n"));
  }
  const openQuestions = record.questions.filter((q) => q.status === "open");
  if (openQuestions.length) {
    push("Questions", "Open questions",
      openQuestions.map((q) => `${q.authorName}: ${q.text}`).join("\n"));
  }
  const sharedNotes = record.noteDocs.find((n) => n.visibility === "shared");
  if (sharedNotes && sharedNotes.blocks.length) {
    push("Shared notes", "Live shared notes",
      sharedNotes.blocks.map((b) => b.text).filter(Boolean).join("\n"));
  }
  if (record.room?.transcripts.length) {
    push("Transcript", "Transcript so far (no speaker attribution)",
      record.room.transcripts.map((t) => t.text).join(" "));
  }

  if (sources.length === 0) {
    return {
      error: null,
      catchup: null,
      message: "There is not enough recorded information yet — no transcript is running and the notes are empty, so I can't summarize what happened.",
      sources: [],
    };
  }

  const text = await groundedCompletion({
    system: CATCHUP_SYSTEM,
    question: "Catch me up on this meeting so far: topics discussed, confirmed decisions, proposed actions, and open questions.",
    sources,
    contextLabel: `the live meeting "${record.title}"`,
  });

  await logAiUsage(user.id, "catchup", { engine: "llm", inputChars: sources.length * 300, outputChars: text.length, durationMs: 0 }).catch(() => {});
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "catchup",
      action: "generate",
      detailJson: JSON.stringify({ meetingRecordId, title: record.title }),
    },
  }).catch(() => {});

  return { error: null, catchup: text, message: null, sources: sources.map((src) => ({
    ref: src.ref, sourceType: "meeting" as const, sourceId: meetingRecordId, label: src.label, title: src.title,
    dateIso: null, excerpt: src.excerpt.slice(0, 260), url: `/meetings/${meetingRecordId}`, via: "structured" as const, meta: {},
  })) };
}

/* ─── Post-meeting summary ────────────────────────────────────────────────── */

export async function buildSummary(user: { id: string; email: string; name: string }, meetingRecordId: string) {
  const access = await canSeeMeeting(user, meetingRecordId);
  if (!access.allowed) return { error: "forbidden" as const };

  const record = await loadRecord(meetingRecordId);
  const sources: IntelSource[] = [];
  let ref = 0;
  const push = (label: string, title: string, excerpt: string) => {
    sources.push({ ref: `S${++ref}`, label, title, date: null, excerpt: excerpt.slice(0, 1400) });
  };

  push("Meeting", record.title, `Purpose: ${record.purpose || "(none stated)"}\nStatus: ${record.status}`);
  const sharedNotes = record.noteDocs.find((n) => n.visibility === "shared");
  if (sharedNotes?.blocks.length) {
    push("Shared notes", "Meeting notes", sharedNotes.blocks.map((b) => b.text).filter(Boolean).join("\n"));
  }
  if (record.decisions.length) {
    push("Decision records", "All decision records",
      record.decisions.map((d) => `[${d.status}${d.visibility === "internal" ? ", internal" : ""}] ${d.title}: ${d.description}${d.outcome ? ` → ${d.outcome}` : ""}`).join("\n"));
  }
  if (record.actions.length) {
    push("Action items", "All action records",
      record.actions.map((a) => `[${a.status}${a.ownerName ? ` — ${a.ownerName}` : " — unassigned"}${a.dueAt ? ` due ${a.dueAt.toISOString().slice(0, 10)}` : ""}] ${a.title}${a.completionNote ? ` (done: ${a.completionNote})` : ""}`).join("\n"));
  }
  const openQuestions = record.questions.filter((q) => q.status === "open");
  if (openQuestions.length) {
    push("Questions", "Open questions", openQuestions.map((q) => `${q.authorName}: ${q.text}`).join("\n"));
  }
  if (record.room?.transcripts.length) {
    push("Transcript", "Transcript (no speaker attribution)", record.room.transcripts.map((t) => t.text).join(" ").slice(0, 2000));
  }
  if (record.outcome?.summary) {
    push("Meeting outcome", "Previously recorded outcome", record.outcome.summary);
  }

  const text = await groundedCompletion({
    system: SUMMARY_SYSTEM,
    question: `Write the post-meeting summary for “${record.title}”.`,
    sources,
    contextLabel: `the meeting "${record.title}"`,
  });

  // Persist as the summary artifact.
  if (record.room) {
    const existing = await artifact(record.room.id, "summary");
    if (existing) {
      await prisma.meetingArtifact.update({
        where: { id: existing.id },
        data: { status: "ready", contentJson: JSON.stringify({ text, generatedAt: new Date().toISOString() }), updatedAt: new Date() },
      });
    } else {
      await prisma.meetingArtifact.create({
        data: { meetingRoomId: record.room.id, kind: "summary", status: "ready", contentJson: JSON.stringify({ text, generatedAt: new Date().toISOString() }) },
      });
    }
  }

  await logAiUsage(user.id, "summary", { engine: "llm", inputChars: sources.length * 300, outputChars: text.length, durationMs: 0 }).catch(() => {});
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "summary",
      action: "generate",
      detailJson: JSON.stringify({ meetingRecordId, title: record.title }),
    },
  }).catch(() => {});

  return { error: null, summary: text };
}

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
