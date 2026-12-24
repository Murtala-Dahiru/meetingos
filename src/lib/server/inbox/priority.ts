import { prisma } from "@/lib/server/db";
import { PRIORITY_THRESHOLD, type PrioritySignalKind } from "@/lib/inbox/model";
import { findDeadlinePhrase } from "@/lib/server/inbox/deadlines";

/**
 * Explainable priority engine (Part 4.2) — deterministic rules, no model
 * calls. Every signal it emits carries a human-readable reason that the UI
 * shows verbatim, and the user can boost or mute any conversation.
 *
 * Deliberate exclusions (spec 4.2): urgent *language* alone ("urgent!!!",
 * "ASAP", red flags in subject) is NOT a signal — senders cry wolf. Signals
 * come from structure: direct questions, deadlines, commitments, starred
 * relationships, and staleness.
 */

export interface PrioritySignalDraft {
  kind: PrioritySignalKind;
  weight: number;
  detail: string;
}

interface AnalysisMessage {
  sentAt: Date;
  isFromOwner: boolean;
  fromName: string;
  bodyPlain: string;
}

export interface PriorityAnalysisInput {
  /** Chronological messages of one conversation. */
  messages: AnalysisMessage[];
  counterpartyEmail: string;
  counterpartyName: string;
  starredContactEmails: string[];
  hasAttachments: boolean;
}

const WEIGHTS: Record<PrioritySignalKind, number> = {
  "direct-question": 40,
  "explicit-deadline": 45,
  "commitment-outstanding": 35,
  "awaiting-reply": 25,
  "unanswered-request": 30,
  "starred-contact": 20,
  "attachment-action": 10,
  "user-boost": 100,
  "user-mute": 0,
};

const REQUEST_PATTERNS = [
  /\b(?:could you|can you|would you|please)\b[^\n.!?]{0,120}?\b(send|share|confirm|complete|review|fill|return|provide|sign|update|let me know)\b/i,
  /\b(?:send|share|confirm|complete|review|fill|return|provide|sign|update)\b[^\n.!?]{0,80}?\b(?:this week|by \w+|today|asap)\b/i,
];

const COMMITMENT_PATTERN =
  /\b(?:i'll|i will|we'll|we will|i can|we can)\b[^\n.!?]{0,140}?\b(send|share|deliver|follow up|get back|review|confirm|provide|return|complete|prepare|draft)\b/i;

function daysBetween(a: Date, b: Date): number {
  return Math.floor(Math.abs(b.getTime() - a.getTime()) / 86_400_000);
}

function trimFragment(text: string, maxLength = 90): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length <= maxLength ? collapsed : `${collapsed.slice(0, maxLength - 1)}…`;
}

/** Deterministic analysis of one conversation. Pure — no I/O, unit-tested. */
export function analyzePriority(input: PriorityAnalysisInput): PrioritySignalDraft[] {
  const signals: PrioritySignalDraft[] = [];
  const now = new Date();
  const messages = input.messages;
  if (messages.length === 0) return signals;

  const lastMessage = messages[messages.length - 1]!;
  const lastFromCounterparty = [...messages].reverse().find((message) => !message.isFromOwner);
  const lastFromOwner = [...messages].reverse().find((message) => message.isFromOwner);
  const ownerRepliedAfter = (message: AnalysisMessage): boolean =>
    Boolean(lastFromOwner && lastFromOwner.sentAt > message.sentAt);

  /* Direct question addressed to the user, not yet answered. */
  if (
    lastFromCounterparty &&
    !ownerRepliedAfter(lastFromCounterparty) &&
    lastFromCounterparty.bodyPlain.includes("?")
  ) {
    const words = lastFromCounterparty.bodyPlain.split(/\s+/).length;
    if (words <= 180) {
      signals.push({
        kind: "direct-question",
        weight: WEIGHTS["direct-question"],
        detail: `${lastFromCounterparty.fromName} asked a direct question (${lastFromCounterparty.sentAt.toLocaleDateString("en-US", { month: "short", day: "numeric" })})`,
      });
    }
  }

  /* Explicit deadline in the latest counterparty message. */
  if (lastFromCounterparty && !ownerRepliedAfter(lastFromCounterparty)) {
    const phrase = findDeadlinePhrase(lastFromCounterparty.bodyPlain);
    if (phrase) {
      signals.push({
        kind: "explicit-deadline",
        weight: WEIGHTS["explicit-deadline"],
        detail: `Mentions a deadline — "${trimFragment(phrase, 60)}"`,
      });
    }
  }

  /* The user committed to something and no reply arrived since. */
  if (lastFromOwner && (!lastFromCounterparty || lastFromCounterparty.sentAt < lastFromOwner.sentAt)) {
    const match = lastFromOwner.bodyPlain.match(COMMITMENT_PATTERN);
    if (match) {
      signals.push({
        kind: "commitment-outstanding",
        weight: WEIGHTS["commitment-outstanding"],
        detail: `You committed to: "${trimFragment(match[0])}" — no reply since`,
      });
    }
  }

  /* The user asked something days ago and it went unanswered. */
  if (
    lastMessage.isFromOwner &&
    lastMessage.bodyPlain.includes("?") &&
    daysBetween(lastMessage.sentAt, now) >= 3
  ) {
    signals.push({
      kind: "awaiting-reply",
      weight: WEIGHTS["awaiting-reply"],
      detail: `You asked a question ${daysBetween(lastMessage.sentAt, now)} days ago — still unanswered`,
    });
  }

  /* A concrete request from the counterparty that the user hasn't answered. */
  if (lastFromCounterparty && !ownerRepliedAfter(lastFromCounterparty)) {
    for (const pattern of REQUEST_PATTERNS) {
      const match = lastFromCounterparty.bodyPlain.match(pattern);
      if (match) {
        signals.push({
          kind: "unanswered-request",
          weight: WEIGHTS["unanswered-request"],
          detail: `${lastFromCounterparty.fromName} requested something — "${trimFragment(match[0])}"`,
        });
        break;
      }
    }
  }

  /* Starred contact (user-selected importance). */
  if (input.starredContactEmails.includes(input.counterpartyEmail.toLowerCase())) {
    signals.push({
      kind: "starred-contact",
      weight: WEIGHTS["starred-contact"],
      detail: `${input.counterpartyName} is one of your starred contacts`,
    });
  }

  /* Attachment plus an open ask. */
  if (
    input.hasAttachments &&
    signals.some((signal) => signal.kind === "unanswered-request" || signal.kind === "direct-question")
  ) {
    signals.push({
      kind: "attachment-action",
      weight: WEIGHTS["attachment-action"],
      detail: "The open request includes an attachment",
    });
  }

  return signals;
}

export function scoreSignals(signals: PrioritySignalDraft[]): number {
  return signals.reduce((total, signal) => total + signal.weight, 0);
}

export function isPriorityScore(score: number): boolean {
  return score >= PRIORITY_THRESHOLD;
}

/**
 * Recomputes and stores signals and scores for the given conversations.
 * Starred contacts are read per owner: one user's preferences never affect
 * another user's mail.
 */
export async function recomputePriority(conversationIds: string[]): Promise<void> {
  const ids = [...new Set(conversationIds)];
  if (ids.length === 0) return;

  const conversations = await prisma.conversation.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      userId: true,
      senderEmail: true,
      senderName: true,
      hasAttachments: true,
      messages: {
        orderBy: { sentAt: "asc" },
        select: {
          sentAt: true,
          isFromOwner: true,
          bodyPlain: true,
          participants: { where: { role: "from" }, select: { name: true } },
        },
      },
    },
  });
  const starred = await prisma.contact.findMany({
    where: { isStarred: true, userId: { in: [...new Set(conversations.map((item) => item.userId))] } },
    select: { userId: true, emailAddress: true },
  });

  const rows: { conversationId: string; kind: string; weight: number; detail: string }[] = [];
  const byScore = new Map<number, string[]>();
  for (const conversation of conversations) {
    const signals = analyzePriority({
      messages: conversation.messages.map((message) => ({
        sentAt: message.sentAt,
        isFromOwner: message.isFromOwner,
        fromName: message.participants[0]?.name ?? "Sender",
        bodyPlain: message.bodyPlain,
      })),
      counterpartyEmail: conversation.senderEmail,
      counterpartyName: conversation.senderName,
      starredContactEmails: starred
        .filter((contact) => contact.userId === conversation.userId)
        .map((contact) => contact.emailAddress.toLowerCase()),
      hasAttachments: conversation.hasAttachments,
    });
    for (const signal of signals) {
      rows.push({ conversationId: conversation.id, kind: signal.kind, weight: signal.weight, detail: signal.detail });
    }
    const score = scoreSignals(signals);
    byScore.set(score, [...(byScore.get(score) ?? []), conversation.id]);
  }

  await prisma.$transaction([
    prisma.prioritySignal.deleteMany({ where: { conversationId: { in: ids } } }),
    ...(rows.length ? [prisma.prioritySignal.createMany({ data: rows })] : []),
    ...[...byScore].map(([score, scoreIds]) =>
      prisma.conversation.updateMany({ where: { id: { in: scoreIds } }, data: { priorityScore: score } }),
    ),
  ]);
}
