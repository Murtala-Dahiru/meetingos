import { createHash } from "node:crypto";
import { prisma } from "@/lib/server/db";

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
        dueAt: new Date(now + 2 * DAY_MS),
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
          dueAt: new Date(now + DAY_MS),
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
      detail: `No reply from ${input.subject ? "the other side" : "them"} for ${Math.floor(
        (now - lastMessage.sentAt.getTime()) / DAY_MS,
      )} days`,
      dueAt: new Date(now + DAY_MS),
      dedupeKey: hashKey([input.conversationId, "awaiting", lastMessage.sentAt.toISOString()]),
    });
  }

  return suggestions;
}

/**
 * Persists new suggestions for a conversation without touching dismissed,
 * done, or user-created items. Called by the sync engine.
 */
export async function upsertFollowUpSuggestions(
  userId: string,
  input: DetectionInput,
): Promise<void> {
  const suggestions = detectFollowUpSuggestions(input);
  for (const suggestion of suggestions) {
    const existing = await prisma.followUp.findUnique({
      where: { userId_dedupeKey: { userId, dedupeKey: suggestion.dedupeKey } },
    });
    if (existing) {
      // Keep dismissed/done items exactly as the user left them.
      if (existing.status === "open") {
        await prisma.followUp.update({
          where: { id: existing.id },
          data: { title: suggestion.title, detail: suggestion.detail, dueAt: suggestion.dueAt },
        });
      }
      continue;
    }
    await prisma.followUp.create({
      data: {
        userId,
        conversationId: input.conversationId,
        origin: "ai-suggested",
        title: suggestion.title,
        detail: suggestion.detail,
        dueAt: suggestion.dueAt,
        status: "open",
        dedupeKey: suggestion.dedupeKey,
      },
    });
  }
}
