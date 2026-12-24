import { removePerson, setRole } from "@/lib/server/communicate/conversations";
import { route } from "@/lib/server/communicate/http";
import { roleSchema } from "@/lib/server/communicate/schemas";

export const PATCH = route({ bucket: "people", limit: 30, body: roleSchema }, ({ ctx, params, body }) => setRole(ctx.user, params.id!, params.userId!, body.role));
/** Removes somebody; "me" leaves. */
export const DELETE = route({ bucket: "people", limit: 30 }, ({ ctx, params }) => removePerson(ctx.user, params.id!, params.userId === "me" ? ctx.user.id : params.userId!));
