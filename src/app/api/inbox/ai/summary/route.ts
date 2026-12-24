import { z } from "zod";
import { AI_SUMMARY_KINDS, type AiSummaryKind } from "@/lib/inbox/model";
import { aiRoute } from "@/lib/server/inbox/ai/http";
import { getOrCreateSummary } from "@/lib/server/inbox/ai/service";

const bodySchema = z.object({
  conversationId: z.string().min(1).max(100),
  kind: z.enum(AI_SUMMARY_KINDS as unknown as [AiSummaryKind, ...AiSummaryKind[]]),
});

export function POST(request: Request) {
  return aiRoute(request, { key: "ai-summary", perMinute: 30 }, async (user) => {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    return parsed.success
      ? getOrCreateSummary(user.id, parsed.data.conversationId, parsed.data.kind, request.signal)
      : null;
  });
}
