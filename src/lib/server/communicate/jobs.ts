import { prisma } from "@/lib/server/db";
import { reconcileCalls } from "./calls";
import { settled } from "./events";
import { clearFiles } from "./files";
import { announce, eraseMessages } from "./messages";
import { deliverPush } from "./push";

/** Background work, called by the scheduler every minute. */
export const communicateJobs = {
  calls: () => reconcileCalls(new Date()),
  push: () => deliverPush(new Date()),
  files: () => clearFiles(new Date()),
  retention: () => applyRetention(new Date()),
  // What the parts above still had to tell the browsers.
  told: () => settled(),
};

/** Deletes what is older than the organization keeps, as if somebody had deleted it by hand. */
export async function applyRetention(now = new Date(), limit = 500): Promise<number> {
  const policies = await prisma.chatPolicy.findMany({ where: { retentionDays: { not: null } }, select: { organizationId: true, retentionDays: true } });
  let erased = 0;
  for (const policy of policies) {
    const old = await prisma.chatMessage.findMany({
      where: { conversation: { organizationId: policy.organizationId }, kind: { in: ["text", "voice", "meeting"] }, deletedAt: null, createdAt: { lt: new Date(now.getTime() - policy.retentionDays! * 86_400_000) } },
      select: { id: true, conversationId: true },
      orderBy: { createdAt: "asc" },
      take: limit - erased,
    });
    for (const conversationId of new Set(old.map((row) => row.conversationId))) {
      const revision = await eraseMessages(conversationId, old.filter((row) => row.conversationId === conversationId).map((row) => row.id), null);
      await announce(conversationId, revision);
    }
    erased += old.length;
    if (erased >= limit) break;
  }
  return erased;
}
