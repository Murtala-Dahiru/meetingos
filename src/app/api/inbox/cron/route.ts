import { cronRoute } from "@/lib/server/cron";
import { prisma } from "@/lib/server/db";
import { tidyDraftFiles } from "@/lib/server/inbox/draft-files";
import { dispatchDueScheduledDrafts } from "@/lib/server/inbox/operations";
import { renewDueWatches } from "@/lib/server/inbox/providers/watch";
import { syncDueAccounts } from "@/lib/server/inbox/sync";

export const maxDuration = 60;

/** What is over and only takes up room. */
async function tidy(now = Date.now()): Promise<number> {
  const [states, events, jobs] = await Promise.all([
    prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date(now) } } }),
    prisma.providerEvent.deleteMany({ where: { receivedAt: { lt: new Date(now - 7 * 86_400_000) } } }),
    prisma.syncJob.deleteMany({ where: { startedAt: { lt: new Date(now - 30 * 86_400_000) } } }),
  ]);
  return states.count + events.count + jobs.count;
}

/**
 * Background work of the inbox for all users. Call it every minute or two.
 * Overlapping calls are safe: syncs hold leases and each draft is claimed once.
 */
export const GET = cronRoute("inbox", {
  sent: () => dispatchDueScheduledDrafts(),
  sync: () => syncDueAccounts({ limit: 25, budgetMs: 35_000 }),
  watches: () => renewDueWatches(),
  tidied: () => tidy(),
  files: () => tidyDraftFiles(),
});
