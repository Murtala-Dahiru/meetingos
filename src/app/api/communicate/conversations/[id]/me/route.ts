import { z } from "zod";
import { joinChannel, updateSeat } from "@/lib/server/communicate/conversations";
import { route } from "@/lib/server/communicate/http";
import { markRead, typing } from "@/lib/server/communicate/messages";
import { seatSchema } from "@/lib/server/communicate/schemas";

const actionSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("join") }),
  z.object({ do: z.literal("read"), seq: z.number().int().min(0) }),
  z.object({ do: z.literal("typing"), threadRootId: z.string().max(64).nullable().default(null) }),
]);

/** What the person does to their own place in the conversation. */
export const POST = route({ bucket: "seat", limit: 300, body: actionSchema }, ({ ctx, params, body }) => {
  if (body.do === "join") return joinChannel(ctx.user, params.id!);
  return body.do === "read" ? markRead(ctx.user, params.id!, body.seq) : typing(ctx.user, params.id!, body.threadRootId);
});
export const PATCH = route({ bucket: "seat", limit: 300, body: seatSchema }, ({ ctx, params, body }) => updateSeat(ctx.user, params.id!, body));
