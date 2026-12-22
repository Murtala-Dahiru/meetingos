import type { Metadata } from "next";
import { ProfileForm } from "@/components/settings/profile-form";
import { SettingsSectionHeading } from "@/components/settings/section-heading";

export const metadata: Metadata = {
  title: "Settings — Profile",
};

export default function SettingsProfilePage() {
  return (
    <>
      <SettingsSectionHeading
        title="Profile"
        description="How you appear in meetings, threads, and memories across MeetingOS."
      />
      <ProfileForm />
    </>
  );
}
