import { createChannel, createGroup, ensureGeneralChannel, listConversations, openDirect } from "@/lib/server/communicate/conversations";
import { route } from "@/lib/server/communicate/http";
import { createSchema } from "@/lib/server/communicate/schemas";

/** GET: the conversations of the active organization, and those joined as a guest. */
export const GET = route({ bucket: "list", limit: 240 }, async ({ ctx, query }) => {
  if (query.get("first") && !ctx.organization.personal) await ensureGeneralChannel(ctx.organization.id);
  return listConversations(ctx.user, ctx.organization.id, query.get("only") || undefined);
});

/** POST: opens a direct conversation, or creates a group or channel. */
export const POST = route({ bucket: "create", limit: 20, body: createSchema }, async ({ ctx, body }) => {
  if (body.kind === "direct") return openDirect(ctx.user, body.organizationId ?? ctx.organization.id, body.userId);
  if (body.kind === "group") return createGroup(ctx.user, ctx.organization.id, body);
  return createChannel(ctx.user, ctx.organization.id, body);
});
