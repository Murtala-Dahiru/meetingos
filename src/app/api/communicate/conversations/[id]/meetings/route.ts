import { route } from "@/lib/server/communicate/http";
import { meetFromConversation, shareRecap } from "@/lib/server/communicate/meetings";
import { meetingSchema } from "@/lib/server/communicate/schemas";

/** Starts or schedules a meeting from the conversation, or posts the recap of one. */
export const POST = route({ bucket: "meet", limit: 15, body: meetingSchema }, ({ ctx, params, body }) =>
  body.do === "meet" ? meetFromConversation(ctx.user, params.id!, body) : shareRecap(ctx.user, params.id!, body.meetingId),
);
