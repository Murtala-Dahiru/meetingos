import { NextResponse } from "next/server";
import { dispatchDueScheduledDrafts } from "@/lib/server/inbox/operations";
import { syncDueAccounts } from "@/lib/server/inbox/sync";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

export const maxDuration = 60;

/**
 * Called by an open Inbox about once a minute: sends due scheduled messages
 * and syncs due accounts, without holding up page rendering.
 */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });
  if (!rateLimit(`inbox-refresh:${user.id}`, 20, 60_000).allowed) {
    return NextResponse.json({ ok: false }, { status: 429 });
  }
  const sent = await dispatchDueScheduledDrafts(user.id);
  const sync = await syncDueAccounts({ userId: user.id, budgetMs: 40_000 });
  return NextResponse.json({ ok: true, changed: sent + sync.changed + sync.failed > 0, pending: sync.pending });
}
