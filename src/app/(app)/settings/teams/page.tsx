import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TeamSettings } from "@/components/settings/organization";
import { getOrgDirectory } from "@/lib/server/people/teams";
import { openOrganization } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Teams" };

export default async function TeamSettingsPage() {
  const { user, org } = await openOrganization("teams");
  const directory = await getOrgDirectory(user.id, org.organizationId);
  if (!directory) notFound();
  return <TeamSettings key={org.organizationId} org={org} teams={directory.teams} />;
}
