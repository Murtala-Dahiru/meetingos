import { z } from "zod";
import { acceptInvite } from "@/lib/server/communicate/guests";
import { route } from "@/lib/server/communicate/http";

export const POST = route({ bucket: "accept", limit: 10, body: z.object({ token: z.string().min(20).max(100) }) }, ({ ctx, body }) => acceptInvite(ctx.user, body.token));
