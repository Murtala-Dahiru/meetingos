import { addPeople } from "@/lib/server/communicate/conversations";
import { route } from "@/lib/server/communicate/http";
import { addSchema } from "@/lib/server/communicate/schemas";

export const POST = route({ bucket: "people", limit: 30, body: addSchema }, ({ ctx, params, body }) => addPeople(ctx.user, params.id!, body.userIds, body.shareHistory));
