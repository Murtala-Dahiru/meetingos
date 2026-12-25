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
 * The inbox AI engine uses this path too.
 */

import { prisma } from "@/lib/server/db";
import { getTenantContext } from "@/lib/server/tenant";
import { getOrgPolicy } from "@/lib/server/settings/org-policy";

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

export class AiDisabledError extends Error {
  constructor() {
    super(AI_STATE_MESSAGE["organization-off"]);
  }
}

type ZaiModule = typeof import("z-ai-web-dev-sdk").default;
type Provider = Awaited<ReturnType<ZaiModule["create"]>>;

let sdkPromise: Promise<ZaiModule> | null = null;

async function loadSdk(): Promise<ZaiModule> {
  if (!sdkPromise) {
    sdkPromise = import("z-ai-web-dev-sdk").then((module) => module.default) as Promise<ZaiModule>;
  }
  return sdkPromise;
}

/**
 * The provider's address and key. From AI_BASE_URL and AI_API_KEY where there
 * are server settings; the SDK by itself only reads a `.z-ai-config` file,
 * and a host such as Vercel has no place for one.
 */
async function provider(): Promise<Provider> {
  const ZAI = await loadSdk();
  const baseUrl = process.env.AI_BASE_URL?.trim().replace(/\/+$/, "");
  const apiKey = process.env.AI_API_KEY?.trim();
  if (!baseUrl && !apiKey) return ZAI.create();
  if (!baseUrl || !apiKey) throw new AiUnavailableError();
  // The types hide the constructor that `create` itself uses.
  return new (ZAI as unknown as new (config: { baseUrl: string; apiKey: string }) => Provider)({ baseUrl, apiKey });
}

/** Providers reached by their own address need to be told which model; the SDK's gateway chooses one. */
const model = () => (process.env.AI_MODEL?.trim() ? { model: process.env.AI_MODEL.trim() } : {});

export type AiState = "ready" | "not-configured" | "organization-off";
export const AI_STATE_MESSAGE: Record<Exclude<AiState, "ready">, string> = {
  "not-configured": "The AI provider is not configured on this server.",
  "organization-off": "Your organization has switched AI off.",
};

/** Who asks, where there is a request. Background work has nobody. */
const asker = () => getTenantContext().catch(() => null);

/** The organization somebody is working in decides for them; they can't. */
async function organizationAllows(): Promise<boolean> {
  const tenant = await asker();
  return !tenant || (await getOrgPolicy(tenant.organization.id)).aiEnabled;
}

/** The server has a provider to ask, whoever may use it. */
export async function aiConfigured(): Promise<boolean> {
  try {
    await provider(); // reads the configuration; no request
    return true;
  } catch {
    return false;
  }
}

/** The organization's no comes first: it holds whether or not there is a provider. */
export async function aiState(): Promise<AiState> {
  if (!(await organizationAllows())) return "organization-off";
  return (await aiConfigured()) ? "ready" : "not-configured";
}

/** The provider is configured (not merely its SDK installed) and the caller's organization allows AI. */
export const aiAvailable = async (): Promise<boolean> => (await aiState()) === "ready";

/** Languages the AI can be asked to write in. */
export const AI_LANGUAGES: Record<string, string> = { en: "English", fr: "French", es: "Spanish", de: "German", pt: "Portuguese", it: "Italian", nl: "Dutch", ha: "Hausa", yo: "Yoruba", ig: "Igbo", sw: "Swahili", ar: "Arabic", hi: "Hindi", zh: "Chinese", ja: "Japanese" };

/** The last check before anything leaves for the provider, and the person's language. */
async function prepare(input: ChatInput): Promise<ChatInput> {
  if (!(await organizationAllows())) throw new AiDisabledError();
  if (input.keepLanguage) return input;
  const tenant = await asker();
  const preference = tenant && (await prisma.aiPreference.findUnique({ where: { userId: tenant.user.id }, select: { language: true } }));
  const language = preference && preference.language !== "en" ? AI_LANGUAGES[preference.language] : undefined;
  if (!language) return input;
  return { ...input, system: `${input.system}\n\nWrite everything the person will read in ${language}. Leave JSON keys, fixed values from the instructions, names, citations and quoted text as they are.` };
}

interface ChatInput {
  system: string;
  user: string;
  timeoutMs?: number;
  /** The task has a language of its own: a translation, or a reply in the tongue of a conversation. */
  keepLanguage?: boolean;
}

/** One non-streaming completion. System prompt is ours (trusted); user content
 *  must already carry untrusted data inside delimiters. */
export async function runLlm(asked: ChatInput, signal?: AbortSignal): Promise<LlmResult> {
  const input = await prepare(asked);
  const started = Date.now();
  const timeoutMs = input.timeoutMs ?? 30_000;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const zai = await provider();

  const completion = await raceTimeout(
    zai.chat.completions.create({
      ...model(),
      messages: [
        { role: "system", content: input.system },
        { role: "user", content: input.user },
      ],
      thinking: { type: "disabled" },
    }),
    timeoutMs,
    signal,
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
  asked: ChatInput,
  signal?: AbortSignal,
): AsyncGenerator<string, void, unknown> {
  const input = await prepare(asked);
  const zai = await provider();

  const stream = (await zai.chat.completions.create({
    ...model(),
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

async function raceTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const aborted = new Promise<never>((_, reject) => {
    onAbort = () => reject(new DOMException("Aborted", "AbortError"));
    signal?.addEventListener("abort", onAbort, { once: true });
  });
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new LlmTimeoutError()), ms);
  });
  try {
    return await Promise.race([promise, timeout, aborted]);
  } finally {
    if (onAbort) signal?.removeEventListener("abort", onAbort);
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
