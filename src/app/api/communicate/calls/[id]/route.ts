import { getCall } from "@/lib/server/communicate/calls";
import { route } from "@/lib/server/communicate/http";

export const GET = route({ bucket: "read", limit: 600 }, ({ ctx, params }) => getCall(ctx.user, params.id!));
