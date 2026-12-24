import { getConversation, updateConversation } from "@/lib/server/communicate/conversations";
import { route } from "@/lib/server/communicate/http";
import { changeSchema } from "@/lib/server/communicate/schemas";

export const GET = route({ bucket: "open", limit: 240 }, ({ ctx, params }) => getConversation(ctx.user, params.id!));
export const PATCH = route({ bucket: "change", limit: 40, body: changeSchema }, ({ ctx, params, body }) => updateConversation(ctx.user, params.id!, body));
