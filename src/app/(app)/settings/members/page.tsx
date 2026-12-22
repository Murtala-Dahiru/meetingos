import type { Metadata } from "next";
import { MembersView } from "@/components/settings/members-view";
import { SettingsSectionHeading } from "@/components/settings/section-heading";

export const metadata: Metadata = {
  title: "Settings — Members",
};

export default function SettingsMembersPage() {
  return (
    <>
      <SettingsSectionHeading
        title="Members"
        description="Invite teammates and manage their access to the workspace."
      />
      <MembersView />
    </>
  );
}
