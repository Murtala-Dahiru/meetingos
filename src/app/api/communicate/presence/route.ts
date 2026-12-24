import { route } from "@/lib/server/communicate/http";
import { getSettings, presenceOf, saveSettings } from "@/lib/server/communicate/presence";
import { settingsSchema } from "@/lib/server/communicate/schemas";

/** GET ?ids=a,b: who is there. Without ids: the person's own settings. */
export const GET = route({ bucket: "presence", limit: 120 }, ({ ctx, query }) => {
  const ids = (query.get("ids") ?? "").split(",").filter(Boolean);
  return ids.length ? presenceOf(ctx.user, ids) : getSettings(ctx.user);
});
export const PATCH = route({ bucket: "settings", limit: 60, body: settingsSchema }, ({ ctx, body }) => saveSettings(ctx.user, body));
