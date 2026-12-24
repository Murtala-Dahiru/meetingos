import type { Metadata } from "next";
import { DataSettings } from "@/components/settings/account";
import { CommunicateSettingsPage } from "@/components/settings/communication";
import { SettingsLink, SettingsPage, SettingsSection } from "@/components/settings/ui";
import { settingsOf } from "@/lib/server/communicate/presence";
import { prisma } from "@/lib/server/db";
import { getOwnProfile } from "@/lib/server/people/profiles";
import { whatLeavingMeans } from "@/lib/server/settings/account";
import { signedInUser } from "@/lib/server/settings/page";
import { getSchedule } from "@/lib/server/settings/schedule";

export const metadata: Metadata = { title: "Privacy and data" };

const AUDIENCE = { public: "Anyone here", organization: "Colleagues", connections: "Connections", private: "Only you" };

export default async function PrivacySettingsPage() {
  const user = await signedInUser();
  const [profile, chat, schedule, leaving] = await Promise.all([getOwnProfile(user), prisma.chatProfile.findUnique({ where: { userId: user.id } }), getSchedule(user.id), whatLeavingMeans(user.id)]);
  return (
    <SettingsPage title="Privacy and data" description="What others see, and what you can take with you or erase.">
      <SettingsSection id="overview" title="What others see">
        <SettingsLink title="Your profile" href="/settings/people#visibility" value={AUDIENCE[profile.aboutAudience]} />
        <SettingsLink title="Phone number" href="/settings/people#visibility" value={AUDIENCE[profile.phoneAudience]} />
        <SettingsLink title="Being found by username or address" href="/settings/people#discoverable" value={profile.discoverable ? "On" : "Off"} />
        <SettingsLink title="When you're busy" description="For colleagues who plan a meeting with you." href="/settings/calendar#free-busy" value={schedule.shareFreeBusy ? "Shown" : "Hidden"} />
        <SettingsLink title="What the AI may use" href="/settings/intelligence#memory" />
      </SettingsSection>
      <CommunicateSettingsPage chat={settingsOf(chat)} privacyOnly />
      <DataSettings email={user.email} leaving={leaving} />
    </SettingsPage>
  );
}
