import type { Metadata } from "next";
import { AppearanceForm } from "@/components/settings/appearance-form";
import { SettingsSectionHeading } from "@/components/settings/section-heading";

export const metadata: Metadata = {
  title: "Settings — Appearance",
};

export default function SettingsAppearancePage() {
  return (
    <>
      <SettingsSectionHeading
        title="Appearance"
        description="Time format, calendar week, and display preferences for the workspace."
      />
      <AppearanceForm />
    </>
  );
}
