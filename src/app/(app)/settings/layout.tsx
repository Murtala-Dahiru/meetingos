import type { Metadata } from "next";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { SettingsNav } from "@/components/settings/settings-nav";

export const metadata: Metadata = {
  title: {
    default: "Settings",
    template: "%s · MeetingOS",
  },
  description: "Your profile, workspace, members, integrations, and security in one place.",
};

export default function SettingsLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <PageContainer>
      <PageHeader
        title="Organization & Settings"
        description="Profile, workspace, members, integrations, and security — everything that governs your MeetingOS workspace."
      />
      <div className="mt-8 grid gap-6 lg:grid-cols-[220px_minmax(0,1fr)] lg:gap-10">
        <SettingsNav />
        <div className="min-w-0 space-y-6">{children}</div>
      </div>
    </PageContainer>
  );
}
