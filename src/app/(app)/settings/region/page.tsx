import type { Metadata } from "next";
import { RegionSettings } from "@/components/settings/personal";
import { signedInUser } from "@/lib/server/settings/page";
import { getSchedule } from "@/lib/server/settings/schedule";

export const metadata: Metadata = { title: "Language and time" };

export default async function RegionSettingsPage() {
  const { timeZone, timeZoneSet } = await getSchedule((await signedInUser()).id);
  return <RegionSettings timeZone={timeZone} timeZoneSet={timeZoneSet} />;
}
