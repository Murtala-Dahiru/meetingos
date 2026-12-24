import { route } from "@/lib/server/communicate/http";
import { changesSince, listMessages, sendMessage } from "@/lib/server/communicate/messages";
import { sendSchema } from "@/lib/server/communicate/schemas";

const number = (value: string | null) => (value !== null && /^\d{1,9}$/.test(value) ? Number(value) : undefined);

/** GET: a page (`before`, `after`, `around` a message number), or everything `since` a revision. */
export const GET = route({ bucket: "read", limit: 600 }, ({ ctx, params, query }) => {
  const since = number(query.get("since"));
  if (since !== undefined) return changesSince(ctx.user, params.id!, since);
  return listMessages(ctx.user, params.id!, { before: number(query.get("before")), after: number(query.get("after")), around: number(query.get("around")) });
});

export const POST = route({ bucket: "send", limit: 60, body: sendSchema }, ({ ctx, params, body }) => sendMessage(ctx.user, params.id!, body));
