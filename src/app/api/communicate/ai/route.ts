import { answer, draftReplies, keepAsFollowUp, suggestMeeting, summarize, translate } from "@/lib/server/communicate/ai";
import { route } from "@/lib/server/communicate/http";
import { aiSchema } from "@/lib/server/communicate/schemas";

export const maxDuration = 60;

/** Results go back to the person who asked. Nothing is posted or changed by them. */
export const POST = route({ bucket: "ai", limit: 15, body: aiSchema }, ({ ctx, body }) => {
  switch (body.task) {
    case "summary": return summarize(ctx.user, body.conversationId, body);
    case "reply": return draftReplies(ctx.user, body.conversationId, body);
    case "translate": return translate(ctx.user, body.conversationId, body.messageId, body.language);
    case "meeting": return suggestMeeting(ctx.user, body.conversationId, body.threadRootId);
    case "ask": return answer(ctx.user, ctx.organization.id, body.question);
    case "follow-up": return keepAsFollowUp(ctx.user, body.conversationId, body);
  }
});
