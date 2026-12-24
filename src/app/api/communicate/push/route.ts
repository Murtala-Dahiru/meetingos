import { z } from "zod";
import { done, fail } from "@/lib/server/communicate/access";
import { route } from "@/lib/server/communicate/http";
import { isPushEndpoint, pushConfigured, pushPublicKey } from "@/lib/server/communicate/push";
import { pushSchema } from "@/lib/server/communicate/schemas";
import { prisma } from "@/lib/server/db";

/** Browsers that agreed to receive push messages. */
export const GET = route({ bucket: "settings", limit: 60 }, async () => done({ publicKey: pushConfigured() ? pushPublicKey() : null }));

export const POST = route({ bucket: "settings", limit: 60, body: pushSchema }, async ({ ctx, body }) => {
  if (!pushConfigured()) return fail("unavailable", "Push notifications aren't set up on this server.");
  if (!isPushEndpoint(body.endpoint)) return fail("invalid", "This browser's push service isn't supported.");
  const data = { userId: ctx.user.id, p256dh: body.keys.p256dh, auth: body.keys.auth };
  // A shared computer: the browser now belongs to whoever signed in last.
  await prisma.pushSubscription.upsert({ where: { endpoint: body.endpoint }, create: { endpoint: body.endpoint, ...data }, update: data });
  return done(null);
});

export const DELETE = route({ bucket: "settings", limit: 60, body: z.object({ endpoint: z.string().max(1000) }) }, async ({ ctx, body }) => {
  await prisma.pushSubscription.deleteMany({ where: { endpoint: body.endpoint, userId: ctx.user.id } });
  return done(null);
});
