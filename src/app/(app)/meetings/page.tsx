import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PageContainer } from "@/components/app/page-header";
import { MeetingsHome } from "@/components/meetings/meetings-home";
import { loadHub } from "@/lib/server/meetings/hub";
import { getTenantContext } from "@/lib/server/tenant";

export const metadata: Metadata = {
  title: "Meetings",
  description: "Your meetings: live now, coming up, and what came out of them.",
};

export default async function MeetingsPage() {
  const tenant = await getTenantContext();
  if (!tenant) redirect("/sign-in");
  return (
    <PageContainer>
      <MeetingsHome data={await loadHub(tenant.user, tenant.organization.id)} />
    </PageContainer>
  );
}
