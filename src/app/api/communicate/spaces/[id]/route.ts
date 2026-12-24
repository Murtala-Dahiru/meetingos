import { updateSpace } from "@/lib/server/communicate/guests";
import { route } from "@/lib/server/communicate/http";
import { spaceChangeSchema } from "@/lib/server/communicate/schemas";

export const PATCH = route({ bucket: "change", limit: 40, body: spaceChangeSchema }, ({ ctx, params, body }) => updateSpace(ctx.user, params.id!, body));
