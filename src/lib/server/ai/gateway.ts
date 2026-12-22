/**
 * AI Gateway — Phase 6's single guarded path to the model provider.
 *
 * Everything that calls an LLM goes through here, so budget limits, timeouts
 * and honest degradation are enforced in exactly one place:
 *  - `aiAvailable()` — is the provider configured at all (honest "AI is not
 *    configured" states depend on this, never on a hardcoded flag).
 *  - `runLlm()` — one completion with a time box (non-streaming features:
 *    query planning, briefs, summaries).
 *  - `streamLlm()` — one completion streamed as text deltas (SSE under the
 *    hood; the parser below matches the provider's actual wire format,
 *    verified against glm-4-plus on this machine).
 *  - Daily per-user budget via AiUsageLog (AI_DAILY_BUDGET, default 200).
 *
 * The inbox AI engine (Phase 2) keeps its own guarded path — this gateway is
 * the Phase 6+ foundation and does not modify Phase 2 behavior.
 */

import { prisma } from "@/lib/server/db";

export interface LlmResult {
  text: string;
  engine: "llm";
  durationMs: number;
  inputChars: number;
  outputChars: number;
}

export class LlmTimeoutError extends Error {
  constructor() {
    super("The AI service took too long to respond.");
  }
}

export class AiUnavailableError extends Error {
  constructor() {
    super("The AI service is not configured.");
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

export async function aiAvailable(): Promise<boolean> {
  try {
    await loadSdk();
    return true;
  } catch {
    return false;
  }
}

interface ChatInput {
  system: string;
  user: string;
  timeoutMs?: number;
}

/** One non-streaming completion. System prompt is ours (trusted); user content
 *  must already carry untrusted data inside delimiters. */
export async function runLlm(input: ChatInput, signal?: AbortSignal): Promise<LlmResult> {
  const started = Date.now();
  const timeoutMs = input.timeoutMs ?? 30_000;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const ZAI = await loadSdk();
  const zai = await ZAI.create();

  const completion = await raceTimeout(
    zai.chat.completions.create({
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
      thinking: { type: "disabled" },
    }),
    timeoutMs,
  );
  const text = completion.choices[0]?.message?.content ?? "";
  return {
    text,
    engine: "llm",
    durationMs: Date.now() - started,
    inputChars: input.system.length + input.user.length,
    outputChars: text.length,
  };
}

/**
 * One streaming completion → async generator of text deltas.
 * The provider returns a ReadableStream of OpenAI-style SSE frames:
 *   data: {"choices":[{"delta":{"content":"…"}}]}  …  data: [DONE]
 */
export async function* streamLlm(
  input: ChatInput,
  signal?: AbortSignal,
): AsyncGenerator<string, void, unknown> {
  const ZAI = await loadSdk();
  const zai = await ZAI.create();

  const stream = (await zai.chat.completions.create({
    messages: [
      { role: "system", content: input.system },
      { role: "user", content: input.user },
    ],
    stream: true,
    thinking: { type: "disabled" },
  })) as ReadableStream<Uint8Array>;

  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      // SSE frames are line-delimited; keep a trailing partial line buffered.
      const lines = buffer.split("\n");
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        const delta = parseSseLine(line);
        if (delta) yield delta;
      }
    }
    const tail = parseSseLine(buffer);
    if (tail) yield tail;
  } finally {
    reader.cancel().catch(() => {});
  }
}

function parseSseLine(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith("data:")) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload || payload === "[DONE]") return null;
  try {
    const parsed = JSON.parse(payload);
    return parsed?.choices?.[0]?.delta?.content ?? null;
  } catch {
    return null;
  }
}

async function raceTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LlmTimeoutError()), ms);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ─── Daily budget (per user, across all Phase 6 features) ─────────────────── */

export interface BudgetStatus {
  used: number;
  limit: number;
  remaining: number;
}

export function aiDailyLimit(): number {
  return (
    Number.parseInt(process.env.AI_DAILY_BUDGET ?? process.env.INBOX_AI_DAILY_BUDGET ?? "200", 10) ||
    200
  );
}

export async function aiBudgetStatus(userId: string): Promise<BudgetStatus> {
  const dayStart = new Date();
  dayStart.setHours(0, 0, 0, 0);
  const used = await prisma.aiUsageLog.count({
    where: { userId, createdAt: { gte: dayStart } },
  });
  const limit = aiDailyLimit();
  return { used, limit, remaining: Math.max(0, limit - used) };
}

export async function assertAiBudget(userId: string): Promise<void> {
  const status = await aiBudgetStatus(userId);
  if (status.remaining <= 0) {
    throw new Error(
      "Daily AI request limit reached. The limit resets tomorrow — this keeps provider costs bounded.",
    );
  }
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
