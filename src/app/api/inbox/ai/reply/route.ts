import { z } from "zod";
import { aiRoute } from "@/lib/server/inbox/ai/http";
import { draftReply, REWRITE_MODES, WRITE_MODES, type ReplyMode } from "@/lib/server/inbox/ai/service";

const MODES = [...Object.keys(WRITE_MODES), ...Object.keys(REWRITE_MODES)] as [ReplyMode, ...ReplyMode[]];

const bodySchema = z.object({
  conversationId: z.string().max(100).nullish(),
  mode: z.enum(MODES),
  draftText: z.string().max(20_000).optional(),
  instruction: z.string().max(600).optional(),
});

/** Returns text for the composer. Never sends anything. */
export function POST(request: Request) {
  return aiRoute(request, { key: "ai-reply", perMinute: 20 }, async (user) => {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    return parsed.success ? draftReply(user.id, parsed.data, request.signal) : null;
  });
}
