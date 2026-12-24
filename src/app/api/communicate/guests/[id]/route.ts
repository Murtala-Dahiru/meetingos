import { revokeGuest, revokeInvite } from "@/lib/server/communicate/guests";
import { route } from "@/lib/server/communicate/http";

/** DELETE: ends somebody's guest access; with ?invite=1 withdraws an invitation. */
export const DELETE = route({ bucket: "invite", limit: 20 }, ({ ctx, params, query }) => (query.get("invite") ? revokeInvite(ctx.user, params.id!) : revokeGuest(ctx.user, ctx.organization.id, params.id!)));
