import { z } from "zod";
import { done } from "@/lib/server/communicate/access";
import { ringingFor } from "@/lib/server/communicate/calls";
import { topicOf } from "@/lib/server/communicate/events";
import { route } from "@/lib/server/communicate/http";
import { getSettings, heartbeat } from "@/lib/server/communicate/presence";
import { unreadBadge } from "@/lib/server/communicate/search";
import { supabaseConfigured, supabasePublishableKey, supabaseUrl } from "@/lib/server/supabase";

/**
 * GET: where this person's news arrives, and what is waiting right now.
 * The topic is a secret between the server and this person's windows.
 */
export const GET = route({ bucket: "live", limit: 60 }, async ({ ctx }) => {
  const [ringing, badge, settings] = await Promise.all([ringingFor(ctx.user), unreadBadge(ctx.user.id), getSettings(ctx.user)]);
  return done({ me: ctx.user.id, live: supabaseConfigured() ? { url: supabaseUrl(), key: supabasePublishableKey(), ...topicOf(ctx.user.id) } : null, ringing, badge, sound: settings.ok && settings.data.sound && settings.data.availability !== "dnd" });
});

/** POST: this window is open; `active` if somebody is using it. */
export const POST = route({ bucket: "live", limit: 60, body: z.object({ active: z.boolean() }) }, ({ ctx, body }) => heartbeat(ctx.user, body.active));
