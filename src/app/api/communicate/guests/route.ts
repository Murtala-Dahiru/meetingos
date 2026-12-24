import { inviteGuest, listGuests, listInvites } from "@/lib/server/communicate/guests";
import { route } from "@/lib/server/communicate/http";
import { inviteSchema } from "@/lib/server/communicate/schemas";

/** GET: guests of the organization, or the invitations of one conversation or space. */
export const GET = route({ bucket: "browse", limit: 120 }, ({ ctx, query }) => {
  const [conversationId, spaceId] = [query.get("conversation") || undefined, query.get("space") || undefined];
  return conversationId || spaceId ? listInvites(ctx.user, { conversationId, spaceId }) : listGuests(ctx.user, ctx.organization.id);
});
/** POST: an invitation link, shown this once. */
export const POST = route({ bucket: "invite", limit: 20, body: inviteSchema }, ({ ctx, body }) => inviteGuest(ctx.user, body));
