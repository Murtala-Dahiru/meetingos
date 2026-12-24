import type { Metadata } from "next";
import { ProfileForm } from "@/components/settings/profile-form";
import { SettingsPage } from "@/components/settings/ui";
import { getOwnProfile } from "@/lib/server/people/profiles";
import { signedInUser } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfileSettingsPage() {
  const profile = await getOwnProfile(await signedInUser());
  return (
    <SettingsPage title="Profile" description="How people see you across MeetingOS.">
      <ProfileForm profile={profile} part="profile" />
    </SettingsPage>
  );
}
