import type { Metadata } from "next";
import { AppearanceSettings } from "@/components/settings/personal";

export const metadata: Metadata = { title: "Appearance" };

export default function AppearanceSettingsPage() {
  return <AppearanceSettings />;
}
