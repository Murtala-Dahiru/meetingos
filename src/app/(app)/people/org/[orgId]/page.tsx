import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getSessionUser } from "@/lib/server/session";
import { getOrganizationProfile } from "@/lib/server/people/organizations";
import { OrganizationProfileView } from "@/components/people/organization-profile";

export const metadata: Metadata = {
  title: "Organization",
  description: "The people, meetings and commitments behind one professional organization.",
};

export default async function OrganizationProfilePage({ params }: { params: Promise<{ orgId: string }> }) {
  const user = await getSessionUser();
  if (!user) redirect("/sign-in");
  const { orgId } = await params;
  const profile = await getOrganizationProfile(user.id, orgId);
  if (!profile) notFound();
  return <OrganizationProfileView profile={profile} />;
}
