import type { Metadata } from "next";
import packageJson from "../../../../../package.json";
import { HelpSettings } from "@/components/settings/help";
import { aiConfigured } from "@/lib/server/ai/gateway";
import { pushConfigured } from "@/lib/server/communicate/push";
import { mailServiceReady } from "@/lib/server/mail/service";
import { livekitConfigured } from "@/lib/server/meetings/livekit";

export const metadata: Metadata = { title: "Help and about" };

export default async function HelpSettingsPage() {
  const services = [
    { name: "Meetings and calls", ok: livekitConfigured(), note: "Live audio and video." },
    { name: "AI", ok: await aiConfigured(), note: "Answers, briefs and summaries. Your organization can switch it off." },
    { name: "Notifications to closed browsers", ok: pushConfigured(), note: "Otherwise they show in the app only." },
    { name: "Email from MeetingOS", ok: mailServiceReady(), note: "Bookings, invitations and security notices." },
  ];
  return <HelpSettings version={packageJson.version} contact={process.env.SUPPORT_EMAIL || null} services={services} />;
}
