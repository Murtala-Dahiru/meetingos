import { getPolicy, savePolicy } from "@/lib/server/communicate/guests";
import { route } from "@/lib/server/communicate/http";
import { policySchema } from "@/lib/server/communicate/schemas";

export const GET = route({ bucket: "browse", limit: 120 }, ({ ctx }) => getPolicy(ctx.user, ctx.organization.id));
export const PATCH = route({ bucket: "settings", limit: 60, body: policySchema }, ({ ctx, body }) => savePolicy(ctx.user, ctx.organization.id, body));
