import type { Metadata } from "next";
import { AccessibilitySettings } from "@/components/settings/personal";

export const metadata: Metadata = { title: "Accessibility" };

export default function AccessibilitySettingsPage() {
  return <AccessibilitySettings />;
}
