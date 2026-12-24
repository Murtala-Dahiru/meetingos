import type { Metadata } from "next";
import { DevicePage } from "@/components/settings/work";

export const metadata: Metadata = { title: "Camera and sound" };

export default function DeviceSettingsPage() {
  return <DevicePage />;
}
