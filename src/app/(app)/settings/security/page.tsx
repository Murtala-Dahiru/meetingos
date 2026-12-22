import type { Metadata } from "next";
import { SecurityView } from "@/components/settings/security-view";
import { SettingsSectionHeading } from "@/components/settings/section-heading";

export const metadata: Metadata = {
  title: "Settings — Security",
};

export default function SettingsSecurityPage() {
  return (
    <>
      <SettingsSectionHeading
        title="Security"
        description="Sessions, sign-in controls, and the safety posture of your workspace."
      />
      <SecurityView />
    </>
  );
}
