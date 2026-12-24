import type { Metadata } from "next";
import { ProfileAddresses, ProfileForm } from "@/components/settings/profile-form";
import { SettingsLink, SettingsPage, SettingsSection } from "@/components/settings/ui";
import { getOwnProfile } from "@/lib/server/people/profiles";
import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { context } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "People" };

export default async function PeopleSettingsPage() {
  const { user, organization } = await context();
  const [profile, rules] = await Promise.all([getOwnProfile(user), getOrgPolicy(organization.id)]);
  return (
    <SettingsPage title="People" description="Who finds you, what they see, and where your contacts come from.">
      <ProfileForm profile={profile} part="people" />
      <ProfileAddresses items={profile.addresses} />
      <SettingsSection title="Your contacts">
        <SettingsLink
          id="contact-sharing"
          title="Shared contacts"
          description={organization.personal ? "Contacts are private to you. You can share single ones once you work in an organization." : rules.contactSharing ? `Contacts are private until you share one with ${organization.name}, on that person's page.` : `${organization.name} has switched sharing off. All your contacts are private.`}
          href="/people"
        />
        <SettingsLink id="contact-import" title="Address books" description="Import people from Google, Outlook or a file." href="/people/import" />
        <SettingsLink id="invitations" title="Connection requests" description="The ones you got and sent." href="/people/invitations" />
      </SettingsSection>
    </SettingsPage>
  );
}
