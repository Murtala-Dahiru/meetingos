import { prisma } from "@/lib/server/db";

/**
 * AI engine (Part 4.6): a single guarded path to the LLM plus a deterministic
 * extractive fallback.
 *
 * - The SDK is imported lazily and cached — if it is unavailable the features
 *   degrade to extractive instead of failing.
 * - Every call is time-boxed; timeouts never hang a request.
 * - Usage is logged per user for the daily budget (INBOX_AI_DAILY_BUDGET).
 */

export interface LlmResult {
  text: string;
  engine: "llm";
  modelId: string | null;
  durationMs: number;
  inputChars: number;
  outputChars: number;
}

export class LlmTimeoutError extends Error {
  constructor() {
    super("The AI service took too long to respond.");
  }
}

type ZaiModule = typeof import("z-ai-web-dev-sdk").default;

let sdkPromise: Promise<ZaiModule> | null = null;

async function loadSdk(): Promise<ZaiModule> {
  if (!sdkPromise) {
    sdkPromise = import("z-ai-web-dev-sdk").then((module) => module.default) as Promise<ZaiModule>;
  }
  return sdkPromise;
}

export async function llmAvailable(): Promise<boolean> {
  try {
    await loadSdk();
    return true;
  } catch {
    return false;
  }
}

/**
 * One chat completion. The system prompt is trusted (ours); the user content
 * carries untrusted email data inside explicit delimiters — see service.ts
 * for the injection defenses layered on top.
 */
export async function runLlm(
  input: { system: string; user: string; timeoutMs?: number },
  signal?: AbortSignal,
): Promise<LlmResult> {
  const started = Date.now();
  const timeoutMs = input.timeoutMs ?? 25_000;

  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const ZAI = await loadSdk();
  const zai = await ZAI.create();

  const completionPromise = zai.chat.completions.create({
    messages: [
      { role: "assistant", content: input.system },
      { role: "user", content: input.user },
    ],
    thinking: { type: "disabled" },
  });

  const timeoutPromise = new Promise<never>((_, reject) => {
    setTimeout(() => reject(new LlmTimeoutError()), timeoutMs);
  });

  const completion = await Promise.race([completionPromise, timeoutPromise]);
  const text = completion.choices[0]?.message?.content ?? "";

  return {
    text,
    engine: "llm",
    modelId: null,
    durationMs: Date.now() - started,
    inputChars: input.system.length + input.user.length,
    outputChars: text.length,
  };
}

/* ─── Daily budget ────────────────────────────────────────────────────────── */

export interface BudgetStatus {
  used: number;
  limit: number;
  remaining: number;
}

export async function aiBudgetStatus(userId: string): Promise<BudgetStatus> {
  const limit = Number.parseInt(process.env.INBOX_AI_DAILY_BUDGET ?? "200", 10) || 200;
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const used = await prisma.aiUsageLog.count({
    where: { userId, createdAt: { gte: dayStart } },
  });
  return { used, limit, remaining: Math.max(0, limit - used) };
}

export async function logAiUsage(
  userId: string,
  feature: string,
  result: { engine: string; inputChars: number; outputChars: number; durationMs: number },
): Promise<void> {
  await prisma.aiUsageLog.create({
    data: {
      userId,
      feature,
      engine: result.engine,
      inputChars: result.inputChars,
      outputChars: result.outputChars,
      durationMs: result.durationMs,
    },
  });
}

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

export function extractiveSummary(digest: string, kind: string): string {
  const sentences = splitSentences(digest);
  if (sentences.length === 0) return "Nothing to summarize yet.";

  const scored = sentences.map((sentence, index) => {
    let score = Math.max(0, 4 - index); // recency within the digest
    if (kind === "questions" && KEYWORDS.question.test(sentence)) score += 3;
    if (kind === "deadlines" && KEYWORDS.deadline.test(sentence)) score += 4;
    if (kind === "requests" && KEYWORDS.request.test(sentence)) score += 4;
    if (kind === "next-steps" && (KEYWORDS.decision.test(sentence) || KEYWORDS.request.test(sentence))) score += 3;
    return { sentence, score, index };
  });

  const top = scored
    .sort((a, b) => b.score - a.score || a.index - b.index)
    .slice(0, kind === "short" ? 3 : 6);

  if (kind === "key-points" || kind === "requests" || kind === "questions" || kind === "deadlines" || kind === "next-steps") {
    if (top.length === 0) return "None found in the conversation so far.";
    return top.map((item) => `• ${item.sentence}`).join("\n");
  }
  return top.map((item) => item.sentence).join(" ");
}
