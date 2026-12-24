import { listFiles } from "@/lib/server/communicate/files";
import { route } from "@/lib/server/communicate/http";
import { listPinned } from "@/lib/server/communicate/search";

const KINDS = ["media", "documents", "audio"] as const;

/** GET ?view=pins | files (&kind=, &before=) */
export const GET = route({ bucket: "read", limit: 600 }, ({ ctx, params, query }) => {
  if (query.get("view") === "pins") return listPinned(ctx.user, params.id!);
  const before = new Date(query.get("before") ?? NaN);
  return listFiles(ctx.user, params.id!, { kind: KINDS.find((kind) => kind === query.get("kind")), before: Number.isNaN(before.getTime()) ? undefined : before });
});
