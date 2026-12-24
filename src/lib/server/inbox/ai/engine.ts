/**
 * Inbox AI engine: the shared gateway (one guarded path to the model, with
 * time limits and the daily budget) plus a deterministic extractive fallback.
 */
export {
  aiAvailable as llmAvailable,
  aiBudgetStatus,
  logAiUsage,
  runLlm,
  LlmTimeoutError,
  type LlmResult,
} from "@/lib/server/ai/gateway";

/* ─── Extractive fallback ─────────────────────────────────────────────────── */

/**
 * Deterministic sentence extraction — no model, no invention. Used when the
 * LLM is unavailable, times out, or returns malformed output. Everything it
 * produces is a verbatim sentence from the source digest.
 */

const KEYWORDS = {
  question: /\?/,
  deadline: /\b(by (monday|tuesday|wednesday|thursday|friday|saturday|sunday|noon|tomorrow)|deadline|due|before the|end of (day|week|month))\b/i,
  request: /\b(could you|can you|please|would you|need you|i need|we need|send|share|confirm|review|sign|complete)\b/i,
  decision: /\b(agreed|decision|approved|confirmed|we will|i'll|we'll|signed off)\b/i,
};

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence.length > 24 && sentence.length < 400);
}

const MATCHERS: Record<string, RegExp[]> = {
  questions: [KEYWORDS.question],
  deadlines: [KEYWORDS.deadline],
  requests: [KEYWORDS.request],
  "next-steps": [KEYWORDS.decision, KEYWORDS.request],
};

/** Verbatim sentences that match what was asked for. Empty when none do. */
export function extractiveItems(text: string, kind: string): string[] {
  const matchers = MATCHERS[kind];
  return splitSentences(text).filter((sentence) => !matchers || matchers.some((matcher) => matcher.test(sentence)));
}

export function extractiveSummary(digest: string, kind: string): string {
  if (splitSentences(digest).length === 0) return "Nothing to summarize yet.";
  const sentences = extractiveItems(digest, kind).slice(0, kind === "short" ? 3 : 6);
  if (sentences.length === 0) return "None found in the conversation so far.";
  return kind === "short" || kind === "detailed"
    ? sentences.join(" ")
    : sentences.map((sentence) => `• ${sentence}`).join("\n");
}
