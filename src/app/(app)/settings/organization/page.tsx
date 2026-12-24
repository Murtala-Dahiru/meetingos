import type { Metadata } from "next";
import { OrganizationSettings } from "@/components/settings/organization";
import { getOrgProfile } from "@/lib/server/settings/organization";
import { openOrganization } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Organization" };

export default async function OrganizationSettingsPage() {
  const { user, org } = await openOrganization("organization");
  const profile = await getOrgProfile(user.id, org.organizationId);
  if (!profile.ok) throw new Error(profile.message);
  return <OrganizationSettings key={org.organizationId} org={org} profile={profile.data} />;
}
