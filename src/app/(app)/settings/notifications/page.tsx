import type { Metadata } from "next";
import { NotificationsForm } from "@/components/settings/notifications-form";
import { SettingsSectionHeading } from "@/components/settings/section-heading";

export const metadata: Metadata = {
  title: "Settings — Notifications",
};

export default function SettingsNotificationsPage() {
  return (
    <>
      <SettingsSectionHeading
        title="Notifications"
        description="Choose what MeetingOS nudges you about — and what it leaves alone."
      />
      <NotificationsForm />
    </>
  );
}
