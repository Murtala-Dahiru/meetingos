import { route } from "@/lib/server/communicate/http";
import { listMentions, listSaved, listThreads, searchMessages } from "@/lib/server/communicate/search";

const date = (value: string | null) => {
  const at = new Date(value ?? NaN);
  return Number.isNaN(at.getTime()) ? undefined : at;
};

/** GET: `view=mentions|saved|threads`, or a search with q, in, from, after, before, has. */
export const GET = route({ bucket: "search", limit: 90 }, ({ ctx, query }) => {
  const before = date(query.get("before"));
  switch (query.get("view")) {
    case "mentions": return listMentions(ctx.user, before);
    case "saved": return listSaved(ctx.user);
    case "threads": return listThreads(ctx.user, before);
  }
  const has = query.get("has");
  return searchMessages(ctx.user, {
    q: (query.get("q") ?? "").slice(0, 200),
    conversationId: query.get("in") || undefined,
    fromUserId: query.get("from") || undefined,
    after: date(query.get("after")),
    before,
    has: has === "file" || has === "link" ? has : undefined,
  });
});
