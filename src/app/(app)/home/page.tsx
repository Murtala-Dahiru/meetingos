import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { HomeView } from "@/components/home/home-view";
import { SetupReminder } from "@/components/onboarding/setup-reminder";
import { aiAvailable } from "@/lib/server/ai/gateway";
import { loadHome, viewerOf } from "@/lib/server/home";
import { ROOM_PRESETS } from "@/lib/server/meetings/room-presets";
import { getTenantContext } from "@/lib/server/tenant";

export const metadata: Metadata = {
  title: "Home",
  description: "What matters now, what comes next, and what needs your answer.",
};

export default async function HomePage() {
  const tenant = await getTenantContext();
  if (!tenant) redirect("/sign-in");

  const now = new Date();
  // The parts are on their way already; the page only waits for the time zone.
  const { context, parts } = loadHome(viewerOf(tenant), now);
  const [zone, aiConfigured] = await Promise.all([context.zone(), aiAvailable()]);
  return (
    <>
    <SetupReminder />
    <HomeView
      frame={{ nowIso: now.toISOString(), timeZone: zone.timeZone, timeZoneSet: zone.timeZoneSet, aiConfigured }}
      parts={parts}
      templates={ROOM_PRESETS.map((preset) => ({ id: preset.id, label: preset.label, topics: preset.agendaSeeds.length }))}
    />
    </>
  );
}
