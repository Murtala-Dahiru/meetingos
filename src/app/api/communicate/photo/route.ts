import { refuse, route } from "@/lib/server/communicate/http";
import { MAX_PHOTO_BYTES, removePhoto, setPhoto } from "@/lib/server/communicate/photos";

/** PUT: the person's own picture, as the bytes of a small image. DELETE: back to initials. */
export const PUT = route({ bucket: "photo", limit: 12 }, async ({ ctx, request }) => {
  if (Number(request.headers.get("content-length") ?? 0) > MAX_PHOTO_BYTES) return refuse("invalid", "The picture is too large.");
  return setPhoto(ctx.user, new Uint8Array(await request.arrayBuffer()), (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase());
});
export const DELETE = route({ bucket: "photo", limit: 12 }, ({ ctx }) => removePhoto(ctx.user));
