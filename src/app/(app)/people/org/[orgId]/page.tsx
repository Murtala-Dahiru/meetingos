import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { OrganizationProfileView } from "@/components/people/organization-profile";
import { getOrganizationProfile } from "@/lib/server/people/organizations";
import { getSessionUser } from "@/lib/server/session";

export const metadata: Metadata = { title: "Organization" };

export default async function OrganizationProfilePage({ params }: { params: Promise<{ orgId: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const profile = await getOrganizationProfile(user.id, (await params).orgId);
  if (!profile) notFound();
  return <OrganizationProfileView key={profile.organization.id} profile={profile} />;
}
