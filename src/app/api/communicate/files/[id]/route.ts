import { completeUpload, discardUpload, openFile, removeFile } from "@/lib/server/communicate/files";
import { refuse, route } from "@/lib/server/communicate/http";

/** GET: checks access, then sends the browser to a link that works for a minute. The browser may
 * use the same link again until shortly before that. */
export const GET = route({ bucket: "file", limit: 600 }, async ({ ctx, params, query }) => {
  const download = query.get("download") === "1";
  const link = await openFile(ctx.user, params.id!, download);
  if (!link.ok) return refuse(link.code, link.message);
  return new Response(null, { status: 302, headers: { Location: link.data, "Cache-Control": download ? "private, no-store" : "private, max-age=45", Vary: "Cookie", "Referrer-Policy": "no-referrer" } });
});
/** POST: the bytes have arrived. */
export const POST = route({ bucket: "upload", limit: 60 }, ({ ctx, params }) => completeUpload(ctx.user, params.id!));
/** DELETE: takes back a sent file, or with ?draft=1 one that wasn't sent. */
export const DELETE = route({ bucket: "act", limit: 120 }, ({ ctx, params, query }) => (query.get("draft") ? discardUpload(ctx.user, params.id!) : removeFile(ctx.user, params.id!)));
