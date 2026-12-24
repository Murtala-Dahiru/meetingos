import { createHash } from "node:crypto";
import { prisma } from "@/lib/server/db";
import { findDeadlinePhrase, resolveDeadline } from "@/lib/server/inbox/deadlines";

/**
 * Follow-up detection (Part 4.4) — deterministic detectors that propose, never
 * impose. Suggestions are stored with origin "ai-suggested" and stay invisible
 * to obligations until the user confirms them. Suggestions carry a stable
 * dedupeKey so repeated syncs and analyses never duplicate or resurrect
 * dismissed items.
 */

export interface FollowUpSuggestion {
  title: string;
  detail: string | null;
  dueAt: Date | null;
  dedupeKey: string;
}

const COMMITMENT_PATTERN =
  /\b(?:i'll|i will|we'll|we will)\b[^\n.!?]{0,140}?\b(send|share|deliver|follow up|get back|review|confirm|provide|return|complete|prepare|draft)\b/i;

const REQUEST_PATTERNS = [
  /\b(?:could you|can you|would you|please)\b[^\n.!?]{0,120}?\b(send|share|confirm|complete|review|fill|return|provide|sign|update)\b/i,
  /\bneeds? (?:to be )?(?:completed|filled|returned|reviewed|signed)\b/i,
];

const DAY_MS = 86_400_000;

function trimFragment(text: string, maxLength = 80): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  return collapsed.length <= maxLength ? collapsed : `${collapsed.slice(0, maxLength - 1)}…`;
}

function hashKey(parts: string[]): string {
  return createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 24);
}

interface DetectionMessage {
  sentAt: Date;
  isFromOwner: boolean;
  fromName: string;
  bodyPlain: string;
}

export interface DetectionInput {
  conversationId: string;
  subject: string;
  messages: DetectionMessage[]; // chronological
}

/** A due date only when the message itself states one. */
function statedDeadline(message: DetectionMessage): Date | null {
  const phrase = findDeadlinePhrase(message.bodyPlain);
  return phrase ? resolveDeadline(phrase, message.sentAt) : null;
}

/** Pure detection — no I/O, unit-tested. */
export function detectFollowUpSuggestions(input: DetectionInput): FollowUpSuggestion[] {
  const suggestions: FollowUpSuggestion[] = [];
  const now = Date.now();
  const messages = input.messages;
  if (messages.length === 0) return suggestions;

  const lastMessage = messages[messages.length - 1]!;
  const lastFromCounterparty = [...messages].reverse().find((message) => !message.isFromOwner);
  const lastFromOwner = [...messages].reverse().find((message) => message.isFromOwner);
  const ownerRepliedAfter = (message: DetectionMessage): boolean =>
    Boolean(lastFromOwner && lastFromOwner.sentAt > message.sentAt);

  /* The user promised something and nobody has replied since. */
  if (lastFromOwner && (!lastFromCounterparty || lastFromCounterparty.sentAt < lastFromOwner.sentAt)) {
    const match = lastFromOwner.bodyPlain.match(COMMITMENT_PATTERN);
    if (match) {
      suggestions.push({
        title: `Send what you promised: ${input.subject}`,
        detail: `You wrote: "${trimFragment(match[0])}"`,
        dueAt: statedDeadline(lastFromOwner),
        dedupeKey: hashKey([input.conversationId, "commitment", trimFragment(match[0], 40)]),
      });
    }
  }

  /* A concrete incoming request the user hasn't answered. */
  if (lastFromCounterparty && !ownerRepliedAfter(lastFromCounterparty)) {
    for (const pattern of REQUEST_PATTERNS) {
      const match = lastFromCounterparty.bodyPlain.match(pattern);
      if (match) {
        suggestions.push({
          title: `Reply to ${lastFromCounterparty.fromName}: ${input.subject}`,
          detail: `They asked: "${trimFragment(match[0])}"`,
          dueAt: statedDeadline(lastFromCounterparty),
          dedupeKey: hashKey([input.conversationId, "request", trimFragment(match[0], 40)]),
        });
        break;
      }
    }
  }

  /* The user's own question went quiet for days. */
  if (
    lastMessage.isFromOwner &&
    lastMessage.bodyPlain.includes("?") &&
    now - lastMessage.sentAt.getTime() >= 3 * DAY_MS
  ) {
    suggestions.push({
      title: `Follow up on your question: ${input.subject}`,
      detail: `No reply for ${Math.floor((now - lastMessage.sentAt.getTime()) / DAY_MS)} days`,
      dueAt: null,
      dedupeKey: hashKey([input.conversationId, "awaiting", lastMessage.sentAt.toISOString()]),
    });
  }

  return suggestions;
}

/**
 * Stores the current suggestions for conversations that changed.
 *
 * Items the user confirmed, completed, snoozed or dismissed are never touched.
 * An open suggestion that no longer applies (the user has replied, say) is
 * withdrawn, so the list doesn't fill up with things already dealt with.
 */
export async function syncFollowUpSuggestions(userId: string, inputs: DetectionInput[]): Promise<void> {
  if (inputs.length === 0) return;
  const detected = inputs.flatMap((input) =>
    detectFollowUpSuggestions(input).map((suggestion) => ({ ...suggestion, conversationId: input.conversationId })),
  );
  const keys = detected.map((item) => item.dedupeKey);

  await prisma.$transaction([
    prisma.followUp.updateMany({
      where: {
        userId,
        origin: "ai-suggested",
        status: "open",
        conversationId: { in: inputs.map((input) => input.conversationId) },
        dedupeKey: { notIn: keys },
      },
      data: { status: "dismissed", completionNotes: "Withdrawn: a later message settled it." },
    }),
    prisma.followUp.createMany({
      skipDuplicates: true, // the key is unique per user, so nothing is suggested twice
      data: detected.map((item) => ({
        userId,
        conversationId: item.conversationId,
        origin: "ai-suggested",
        title: item.title.slice(0, 200),
        detail: item.detail,
        dueAt: item.dueAt,
        status: "open",
        dedupeKey: item.dedupeKey,
      })),
    }),
  ]);
}
