/**
 * Safe AI actions — the ONLY path from an AI proposal to a real write.
 *
 * Lifecycle (spec Part 14): user request → AI interpretation → structured
 * proposal (AiActionProposal, status "proposed") → user approval →
 * server-side validation (access + payload, INDEPENDENT of the model) →
 * authorized execution → result verification → audit record.
 *
 * Hard rules:
 *  - The model NEVER receives DB write access. It emits typed JSON payloads
 *    that are re-validated here before execution.
 *  - No action sends external messages. email-draft creates an Inbox Draft
 *    only; sending remains a separate explicit user action in the Inbox.
 *  - Meeting-scoped writes require canSeeMeeting access, re-checked at
 *    execution time (not at proposal time).
 *  - Created actions/decisions enter the canonical lifecycle as PROPOSALS
 *    (status "proposed", source "assistant") — they never become obligations
 *    without a human accepting them in the workspace.
 */

import { prisma } from "@/lib/server/db";
import { reportError } from "@/lib/server/report-error";
import { canSeeMeeting } from "./memory/access";
import { logAiUsage } from "./gateway";

export type ProposalKind =
  | "agenda-item"
  | "action"
  | "decision-draft"
  | "email-draft"
  | "follow-up";

export interface ProposalPayload {
  meetingRecordId?: string;
  title?: string;
  description?: string;
  ownerName?: string;
  dueAt?: string;
  priority?: string;
  rationale?: string;
  presenterName?: string;
  subject?: string;
  body?: string;
  to?: string[];
  conversationId?: string;
}

export const PROPOSAL_KINDS: ProposalKind[] = [
  "agenda-item",
  "action",
  "decision-draft",
  "email-draft",
  "follow-up",
];

/** Validated, normalized payload ready for execution. */
export type ValidatedPayload =
  | { kind: "agenda-item"; meetingRecordId: string; title: string; description: string; presenterName: string }
  | { kind: "action"; meetingRecordId: string; title: string; description: string; ownerName: string; dueAt: Date | null; priority: string }
  | { kind: "decision-draft"; meetingRecordId: string; title: string; description: string; rationale: string }
  | { kind: "email-draft"; subject: string; body: string; to: string[] }
  | { kind: "follow-up"; title: string; detail: string; dueAt: Date | null; conversationId: string | null };

export type ValidationResult =
  | { ok: true; payload: ValidatedPayload }
  | { ok: false; error: string };

/**
 * Validates a proposed payload against the user's ACTUAL access — the model
 * cannot widen scope. Called at extraction (best effort) and again at
 * execution (authoritative).
 */
export async function validateProposal(
  user: { id: string; email: string; name: string },
  kind: ProposalKind,
  raw: ProposalPayload,
): Promise<ValidationResult> {
  const title = (raw.title ?? raw.subject ?? "").trim().slice(0, 200);
  const description = (raw.description ?? "").trim().slice(0, 2000);

  if (kind === "agenda-item" || kind === "action" || kind === "decision-draft") {
    if (!raw.meetingRecordId) return { ok: false, error: "A meeting must be specified." };
    const access = await canSeeMeeting(user, raw.meetingRecordId);
    if (!access.allowed) {
      return { ok: false, error: "You don't have access to that meeting." };
    }
    if (!title) return { ok: false, error: "A title is required." };

    if (kind === "agenda-item") {
      return {
        ok: true,
        payload: {
          kind, meetingRecordId: raw.meetingRecordId, title, description,
          presenterName: (raw.presenterName ?? "").trim().slice(0, 120),
        },
      };
    }
    if (kind === "action") {
      let dueAt: Date | null = null;
      if (raw.dueAt) {
        const parsed = new Date(raw.dueAt);
        if (Number.isNaN(parsed.getTime())) return { ok: false, error: "Invalid due date." };
        dueAt = parsed;
      }
      const priority = ["low", "normal", "high", "urgent"].includes(raw.priority ?? "")
        ? (raw.priority as string)
        : "normal";
      return {
        ok: true,
        payload: {
          kind, meetingRecordId: raw.meetingRecordId, title, description,
          ownerName: (raw.ownerName ?? "").trim().slice(0, 120),
          dueAt, priority,
        },
      };
    }
    return {
      ok: true,
      payload: {
        kind, meetingRecordId: raw.meetingRecordId, title, description,
        rationale: (raw.rationale ?? "").trim().slice(0, 2000),
      },
    };
  }

  if (kind === "email-draft") {
    const subject = (raw.subject ?? title).trim().slice(0, 300);
    const body = (raw.body ?? "").trim().slice(0, 20_000);
    if (!subject && !body) return { ok: false, error: "Draft needs a subject or body." };
    const to = (raw.to ?? []).filter((a) => typeof a === "string" && a.includes("@")).slice(0, 10);
    return { ok: true, payload: { kind: "email-draft", subject, body, to } };
  }

  // follow-up
  if (!title) return { ok: false, error: "A title is required." };
  let dueAt: Date | null = null;
  if (raw.dueAt) {
    const parsed = new Date(raw.dueAt);
    if (Number.isNaN(parsed.getTime())) return { ok: false, error: "Invalid due date." };
    dueAt = parsed;
  }
  let conversationId: string | null = null;
  if (raw.conversationId) {
    const conversation = await prisma.conversation.findFirst({
      where: { id: raw.conversationId, userId: user.id },
      select: { id: true },
    });
    conversationId = conversation?.id ?? null;
  }
  return { ok: true, payload: { kind: "follow-up", title, detail: description, dueAt, conversationId } };
}

export interface ExecutionResult {
  ok: boolean;
  message: string;
  targetRef?: string;
}

/** Executes an approved proposal. Access re-validated inside. */
export async function executeProposal(
  user: { id: string; email: string; name: string },
  proposal: { id: string; kind: string; payloadJson: string },
): Promise<ExecutionResult> {
  let raw: ProposalPayload;
  try {
    raw = JSON.parse(proposal.payloadJson);
  } catch {
    return { ok: false, message: "The proposal payload is corrupted." };
  }

  const validated = await validateProposal(user, proposal.kind as ProposalKind, raw);
  if (!validated.ok) return { ok: false, message: validated.error };
  const payload = validated.payload;

  try {
    if (payload.kind === "agenda-item") {
      const max = await prisma.meetingAgendaItem.aggregate({
        where: { meetingRecordId: payload.meetingRecordId },
        _max: { position: true },
      });
      const item = await prisma.meetingAgendaItem.create({
        data: {
          meetingRecordId: payload.meetingRecordId,
          position: (max._max.position ?? 0) + 1,
          title: payload.title,
          description: payload.description,
          presenterName: payload.presenterName,
          notes: "Added from a Copilot suggestion — review and adjust.",
        },
      });
      return {
        ok: true,
        message: `Agenda item “${payload.title}” added.`,
        targetRef: `/meetings/${payload.meetingRecordId}#agenda-${item.id}`,
      };
    }

    if (payload.kind === "action") {
      const action = await prisma.meetingAction.create({
        data: {
          meetingRecordId: payload.meetingRecordId,
          title: payload.title,
          description: payload.description,
          ownerName: payload.ownerName,
          dueAt: payload.dueAt,
          priority: payload.priority,
          // The safe lifecycle: proposed by the assistant, needs human acceptance.
          status: "proposed",
          source: "assistant",
          creatorId: user.id,
          creatorName: `${user.name} (via Copilot)`,
        },
      });
      await prisma.meetingActionEvent.create({
        data: {
          actionId: action.id,
          kind: "comment",
          actorId: user.id,
          actorName: user.name,
          text: "Proposed by the Copilot and approved by the user — still needs an owner to accept it.",
        },
      });
      return {
        ok: true,
        message: `Action “${payload.title}” proposed in the meeting — an owner still needs to accept it.`,
        targetRef: `/meetings/${payload.meetingRecordId}`,
      };
    }

    if (payload.kind === "decision-draft") {
      await prisma.meetingDecision.create({
        data: {
          meetingRecordId: payload.meetingRecordId,
          title: payload.title,
          description: payload.description,
          rationale: payload.rationale,
          proposedById: user.id,
          proposedByName: `${user.name} (AI draft)`,
          status: "proposed",
        },
      });
      return {
        ok: true,
        message: `Decision draft “${payload.title}” added as proposed — confirm it in the Decisions panel.`,
        targetRef: `/meetings/${payload.meetingRecordId}`,
      };
    }

    if (payload.kind === "email-draft") {
      const account = await prisma.connectedAccount.findFirst({
        where: { userId: user.id },
        orderBy: { createdAt: "asc" },
      });
      if (!account) return { ok: false, message: "No connected mailbox to create the draft in." };
      const draft = await prisma.draft.create({
        data: {
          userId: user.id,
          connectedAccountId: account.id,
          composeKind: "to",
          toAddresses: JSON.stringify(payload.to),
          subject: payload.subject,
          bodyPlain: payload.body,
          state: "draft",
        },
      });
      return {
        ok: true,
        message: `Draft “${payload.subject || "(no subject)"}” saved to your Inbox — nothing was sent.`,
        targetRef: `/inbox?draft=${draft.id}`,
      };
    }

    // follow-up
    const followUp = await prisma.followUp.create({
      data: {
        userId: user.id,
        origin: "confirmed",
        title: payload.title,
        detail: payload.detail,
        dueAt: payload.dueAt,
        conversationId: payload.conversationId,
        status: "open",
      },
    });
    return {
      ok: true,
      message: `Follow-up “${payload.title}” scheduled.`,
      targetRef: `/inbox?followUp=${followUp.id}`,
    };
  } catch (error) {
    reportError(error, { kind: "request", where: "ai.action" });
    return {
      ok: false,
      message: "That didn't work. Try again.",
    };
  }
}

/** Persists proposals after validating them (status stays "proposed"). */
export async function persistProposals(
  user: { id: string; email: string; name: string },
  conversationId: string | null,
  candidates: { kind: ProposalKind; payload: ProposalPayload }[],
): Promise<{ proposalId: string; kind: ProposalKind; title: string; description: string; payload: ProposalPayload }[]> {
  const saved: { proposalId: string; kind: ProposalKind; title: string; description: string; payload: ProposalPayload }[] = [];
  for (const candidate of candidates.slice(0, 4)) {
    const validated = await validateProposal(user, candidate.kind, candidate.payload);
    if (!validated.ok) continue;
    const row = await prisma.aiActionProposal.create({
      data: {
        userId: user.id,
        conversationId,
        kind: candidate.kind,
        title: proposalTitle(validated.payload),
        payloadJson: JSON.stringify(candidate.payload),
        status: "proposed",
      },
    });
    saved.push({
      proposalId: row.id,
      kind: candidate.kind,
      title: row.title,
      description: proposalDescription(validated.payload),
      payload: candidate.payload,
    });
  }
  return saved;
}

function proposalTitle(payload: ValidatedPayload): string {
  switch (payload.kind) {
    case "agenda-item": return `Add agenda item: ${payload.title}`;
    case "action": return `Propose action: ${payload.title}`;
    case "decision-draft": return `Draft decision: ${payload.title}`;
    case "email-draft": return `Draft email: ${payload.subject || "(no subject)"}`;
    case "follow-up": return `Schedule follow-up: ${payload.title}`;
  }
}

function proposalDescription(payload: ValidatedPayload): string {
  switch (payload.kind) {
    case "agenda-item":
    case "action":
    case "decision-draft":
    case "follow-up":
      return payload.kind === "follow-up" ? payload.detail : payload.description;
    case "email-draft":
      return `To: ${payload.to.join(", ") || "(no recipient yet)"} — saved as a draft, never sent automatically.`;
  }
}

export async function auditAction(
  userId: string,
  action: string,
  detail: Record<string, unknown>,
): Promise<void> {
  await prisma.aiActivity.create({
    data: { userId, feature: "action", action, detailJson: JSON.stringify(detail) },
  }).catch(() => {});
  await logAiUsage(userId, "action", { engine: "llm", inputChars: 0, outputChars: 0, durationMs: 0 }).catch(() => {});
}
