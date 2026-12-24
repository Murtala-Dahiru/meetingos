import { findPeople } from "@/lib/server/communicate/conversations";
import { route } from "@/lib/server/communicate/http";

export const GET = route({ bucket: "browse", limit: 120 }, ({ ctx, query }) => findPeople(ctx.user, ctx.organization.id, (query.get("q") ?? "").trim().slice(0, 80)));
