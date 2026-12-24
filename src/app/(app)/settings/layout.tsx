import type { Metadata } from "next";
import { SettingsShell } from "@/components/settings/shell";

export const metadata: Metadata = {
  title: { default: "Settings", template: "%s · Settings · MeetingOS" },
  description: "Your account, how MeetingOS behaves for you, and your organization.",
};

export default function SettingsLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <SettingsShell>{children}</SettingsShell>;
}
