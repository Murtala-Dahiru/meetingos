import { refuse, route } from "@/lib/server/communicate/http";
import { openPhoto } from "@/lib/server/communicate/photos";

/** GET: somebody's picture, for those who may see them. The address changes with the picture, so the browser may keep it. */
export const GET = route({ bucket: "photo-view", limit: 900 }, async ({ ctx, params, query }) => {
  const photo = await openPhoto(ctx.user, params.userId!);
  if (!photo.ok) return refuse(photo.code, photo.message);
  const stored = await fetch(photo.data.link, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
  if (!stored?.ok) return refuse("unavailable", "The picture can't be loaded right now.");
  return new Response(stored.body, {
    headers: {
      "Content-Type": photo.data.mimeType,
      "Cache-Control": query.get("v") === photo.data.version ? "private, max-age=604800, immutable" : "private, max-age=60",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'",
      Vary: "Cookie",
    },
  });
});
