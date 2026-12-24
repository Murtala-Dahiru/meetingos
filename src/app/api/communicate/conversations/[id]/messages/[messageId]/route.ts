import { route } from "@/lib/server/communicate/http";
import { deleteMessage, editMessage, follow, forwardMessage, getMessage, getThread, listVersions, pin, react, readThread, resolve, save } from "@/lib/server/communicate/messages";
import { messageActionSchema } from "@/lib/server/communicate/schemas";

/** GET: one message; `?view=thread` with its replies, `?view=versions` what it said before. */
export const GET = route({ bucket: "read", limit: 600 }, ({ ctx, params, query }) => {
  const [conversation, message] = [params.id!, params.messageId!];
  const before = Number(query.get("before") ?? NaN);
  if (query.get("view") === "thread") return getThread(ctx.user, conversation, message, Number.isInteger(before) ? before : undefined);
  if (query.get("view") === "versions") return listVersions(ctx.user, conversation, message);
  return getMessage(ctx.user, conversation, message);
});

export const PATCH = route({ bucket: "act", limit: 120, body: messageActionSchema }, ({ ctx, params, body }) => {
  const [viewer, conversation, message] = [ctx.user, params.id!, params.messageId!];
  switch (body.do) {
    case "edit": return editMessage(viewer, conversation, message, body.body);
    case "react": return react(viewer, conversation, message, body.emoji, body.on);
    case "pin": return pin(viewer, conversation, message, body.on);
    case "resolve": return resolve(viewer, conversation, message, body.on);
    case "save": return save(viewer, conversation, message, body.on);
    case "follow": return follow(viewer, conversation, message, body.on);
    case "read-thread": return readThread(viewer, conversation, message, body.seq);
    case "forward": return forwardMessage(viewer, conversation, message, body.to, body);
  }
});

export const DELETE = route({ bucket: "act", limit: 120 }, ({ ctx, params }) => deleteMessage(ctx.user, params.id!, params.messageId!));
