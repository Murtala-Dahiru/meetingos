import type { Metadata } from "next";
import { CommunicateSettingsPage } from "@/components/settings/communication";
import { settingsOf } from "@/lib/server/communicate/presence";
import { prisma } from "@/lib/server/db";
import { signedInUser } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Communicate" };

export default async function CommunicatePage() {
  const user = await signedInUser();
  return <CommunicateSettingsPage chat={settingsOf(await prisma.chatProfile.findUnique({ where: { userId: user.id } }))} />;
}
