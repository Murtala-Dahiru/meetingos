import type { Metadata } from "next";
import { PolicySettings } from "@/components/settings/organization";
import { readOrgPolicy } from "@/lib/server/settings/org-policy";
import { openOrganization } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Rules" };

export default async function PolicySettingsPage() {
  const { user, org } = await openOrganization("policies");
  const rules = await readOrgPolicy(user.id, org.organizationId);
  if (!rules.ok) throw new Error(rules.message);
  return <PolicySettings key={org.organizationId} org={org} policy={rules.data.policy} />;
}
