import type { Metadata } from "next";
import { ActivitySettings } from "@/components/settings/organization";
import { listOrgAudit } from "@/lib/server/orgs/service";
import { openOrganization } from "@/lib/server/settings/page";
import { activityText } from "@/lib/settings/activity";

export const metadata: Metadata = { title: "Activity" };

export default async function ActivitySettingsPage() {
  const { user, org } = await openOrganization("activity");
  const log = await listOrgAudit(user.id, org.organizationId);
  if (!log.ok) throw new Error(log.message);
  return <ActivitySettings org={org} rows={log.data.map((row) => ({ id: row.id, what: activityText(row.action), who: row.actorName ?? "Somebody no longer here", refused: row.outcome !== "success", at: row.createdAt }))} />;
}
