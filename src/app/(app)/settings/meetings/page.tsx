import type { Metadata } from "next";
import { MeetingSettings } from "@/components/settings/work";
import { prisma } from "@/lib/server/db";
import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { context } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Meetings" };

export default async function MeetingSettingsPage() {
  const { user, organization } = await context();
  const [rules, room] = await Promise.all([
    getOrgPolicy(organization.id),
    prisma.meetingRecord.findFirst({ where: { userId: user.id, purpose: "personal-room" }, orderBy: { createdAt: "asc" }, select: { id: true } }),
  ]);
  return <MeetingSettings rules={rules} room={room ? `/meetings/${room.id}` : null} />;
}
