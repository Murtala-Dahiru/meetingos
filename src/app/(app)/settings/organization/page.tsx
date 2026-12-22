import type { Metadata } from "next";
import { OrganizationForm } from "@/components/settings/organization-form";
import { SettingsSectionHeading } from "@/components/settings/section-heading";

export const metadata: Metadata = {
  title: "Settings — Organization",
};

export default function SettingsOrganizationPage() {
  return (
    <>
      <SettingsSectionHeading
        title="Organization"
        description="Your workspace name and organization settings. Roles and policies grow here over time."
      />
      <OrganizationForm />
    </>
  );
}
