import type { Metadata } from "next";
import { IntegrationsView } from "@/components/settings/integrations-view";
import { SettingsSectionHeading } from "@/components/settings/section-heading";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";
import { accountToView } from "@/lib/server/inbox/queries";

export const metadata: Metadata = {
  title: "Settings — Integrations",
};

export default async function SettingsIntegrationsPage() {
  const user = await getSessionUser();
  const accountRows = user
    ? await prisma.connectedAccount.findMany({
        where: { userId: user.id, status: { not: "disconnected" } },
        orderBy: { createdAt: "asc" },
      })
    : [];
  const accounts = await Promise.all(accountRows.map((account) => accountToView(account)));

  return (
    <>
      <SettingsSectionHeading
        title="Integrations"
        description="Connect the tools your team already uses — every connection opt-in and revocable."
      />
      <IntegrationsView accounts={accounts} />
    </>
  );
}
