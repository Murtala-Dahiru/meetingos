import { route } from "@/lib/server/communicate/http";
import { discussMeeting, meetingTalk } from "@/lib/server/communicate/meetings";

/** GET: whether a meeting has a conversation. */
export const GET = route({ bucket: "read", limit: 240 }, ({ ctx, params }) => meetingTalk(ctx.user, params.id!, ctx.organization.id));

/** POST: opens it, or starts one with the people of the meeting. */
export const POST = route({ bucket: "create", limit: 20 }, ({ ctx, params }) => discussMeeting(ctx.user, params.id!, ctx.organization.id));
