import type { Metadata } from "next";
import { IntelligenceSettings } from "@/components/settings/work";
import { aiBudgetStatus, aiState } from "@/lib/server/ai/gateway";
import { prisma } from "@/lib/server/db";
import { context } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Intelligence" };

export default async function IntelligenceSettingsPage() {
  const { user, organization } = await context();
  const [saved, state, budget] = await Promise.all([prisma.aiPreference.findUnique({ where: { userId: user.id } }), aiState(), aiBudgetStatus(user.id)]);
  const preferences = saved ?? { responseLength: "standard", briefingStyle: "bullets", language: "en", memoryEnabled: true };
  return <IntelligenceSettings preferences={preferences} state={state} organization={organization.name} usedToday={budget.used} limit={budget.limit} />;
}
