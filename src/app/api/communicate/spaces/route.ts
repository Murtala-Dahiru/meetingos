import { createSpace, listSpaces } from "@/lib/server/communicate/guests";
import { route } from "@/lib/server/communicate/http";
import { spaceSchema } from "@/lib/server/communicate/schemas";

export const GET = route({ bucket: "browse", limit: 120 }, ({ ctx }) => listSpaces(ctx.user, ctx.organization.id));
export const POST = route({ bucket: "create", limit: 20, body: spaceSchema }, ({ ctx, body }) => createSpace(ctx.user, ctx.organization.id, body));
