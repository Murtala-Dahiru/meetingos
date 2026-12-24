import type { Metadata } from "next";
import { NotificationSettings } from "@/components/settings/communication";
import { pushConfigured } from "@/lib/server/communicate/push";
import { settingsOf } from "@/lib/server/communicate/presence";
import { prisma } from "@/lib/server/db";
import { mailServiceReady } from "@/lib/server/mail/service";
import { signedInUser } from "@/lib/server/settings/page";
import { getNoticePrefs } from "@/lib/server/settings/preferences";
import { getSchedule } from "@/lib/server/settings/schedule";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationSettingsPage() {
  const user = await signedInUser();
  const [notices, chat, schedule] = await Promise.all([getNoticePrefs(user.id), prisma.chatProfile.findUnique({ where: { userId: user.id } }), getSchedule(user.id)]);
  return <NotificationSettings notices={notices} chat={settingsOf(chat)} schedule={schedule} channels={{ push: pushConfigured(), mail: mailServiceReady() }} />;
}
