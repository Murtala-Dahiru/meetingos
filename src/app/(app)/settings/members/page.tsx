import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MemberSettings } from "@/components/settings/organization";
import { listInvitations, listSuspended } from "@/lib/server/orgs/service";
import { getOrgDirectory } from "@/lib/server/people/teams";
import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { openOrganization } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Members" };

export default async function MemberSettingsPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const { user, org } = await openOrganization("members");
  const { q } = await searchParams;
  const admin = org.role !== "member";
  const [directory, invitations, suspended, policy] = await Promise.all([
    getOrgDirectory(user.id, org.organizationId, { q: typeof q === "string" ? q.slice(0, 100) : null }),
    admin ? listInvitations(user.id, org.organizationId) : null,
    admin ? listSuspended(user.id, org.organizationId) : null,
    getOrgPolicy(org.organizationId),
  ]);
  if (!directory) notFound();
  return <MemberSettings key={org.organizationId} org={org} directory={directory} suspended={suspended?.ok ? suspended.data : []} invitations={invitations?.ok ? invitations.data.filter((item) => item.status === "pending") : []} domains={admin ? policy.inviteDomains : []} />;
}
