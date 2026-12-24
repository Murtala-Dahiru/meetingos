import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { prisma } from "@/lib/server/db";
import { AiDisabledError } from "@/lib/server/ai/gateway";
import { copilotAnswer } from "@/lib/server/ai/rag";
import { reportError } from "@/lib/server/report-error";

/**
 * POST /api/ai/copilot — streaming Copilot answers over SSE.
 *
 * Server-sent events (all single-line JSON):
 *   {"type":"conversation","conversationId":"…"}
 *   {"type":"sources","sources":[…citation cards…]}
 *   {"type":"delta","text":"…"}
 *   {"type":"done","engine":"llm","durationMs":…,"answer":"…"}
 *   {"type":"error","code":"…","message":"…"}
 *
 * Authorization: session user only. The requested context (module/entity) is
 * validated server-side inside the RAG pipeline — it biases retrieval but
 * never grants access. Demo Mode flows through the same session checks.
 */

const bodySchema = z.object({
  question: z.string().min(1).max(2000),
  contextType: z.enum(["global", "home", "inbox", "calendar", "meetings", "people", "meeting"]).default("global"),
  contextId: z.string().nullable().optional(),
  conversationId: z.string().nullable().optional(),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(4000) }))
    .max(10)
    .optional(),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return Response.json({ ok: false, message: "Sign in to use the Copilot." }, { status: 401 });
  }
  const limit = rateLimit(`ai-copilot:${user.id}`, 20, 60_000);
  if (!limit.allowed) {
    return Response.json(
      { ok: false, message: "Slow down a moment — too many Copilot requests." },
      { status: 429 },
    );
  }

  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  const prefsRow = await prisma.aiPreference.findUnique({ where: { userId: user.id } });
  const prefs = { responseLength: prefsRow?.responseLength ?? "standard" };

  const encoder = new TextEncoder();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
      };
      try {
        for await (const event of copilotAnswer(
          { id: user.id, email: user.email, name: user.name },
          prefs,
          {
            question: parsed.data.question,
            contextType: parsed.data.contextType,
            contextId: parsed.data.contextId ?? null,
            conversationId: parsed.data.conversationId ?? null,
            history: parsed.data.history,
          },
          abort.signal,
        )) {
          send(event);
        }
      } catch (error) {
        // Only messages written for people go out; anything else may name our insides.
        const known = error instanceof AiDisabledError;
        if (!known && !abort.signal.aborted) reportError(error, { kind: "request", where: "/api/ai/copilot" });
        send({
          type: "error",
          code: "provider-error",
          message: known ? error.message : "The assistant couldn't answer. Try again.",
        });
      } finally {
        controller.close();
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
