import type { Metadata } from "next";
import { AccountsPanel } from "@/components/inbox/connect-account-dialog";
import { SettingsLink, SettingsPage, SettingsSection } from "@/components/settings/ui";
import { providerRegistrations } from "@/lib/inbox/providers/registry";
import { prisma } from "@/lib/server/db";
import { accountToView } from "@/lib/server/inbox/queries";
import { signedInUser } from "@/lib/server/settings/page";

export const metadata: Metadata = { title: "Inbox" };

export default async function InboxSettingsPage() {
  const user = await signedInUser();
  const rows = await prisma.connectedAccount.findMany({ where: { userId: user.id, status: { not: "disconnected" } }, orderBy: { createdAt: "asc" } });
  const accounts = await Promise.all(rows.map((row) => accountToView(row)));
  return (
    <SettingsPage title="Inbox" description="The mailboxes MeetingOS reads and sends from. Only you see them.">
      <SettingsSection id="mailboxes" title="Email accounts" description="Disconnecting deletes MeetingOS's access and its copies. Your mailbox itself isn't changed.">
        <div className="py-4"><AccountsPanel accounts={accounts} providers={providerRegistrations()} /></div>
      </SettingsSection>
      <SettingsSection title="Related">
        <SettingsLink id="mail-notices" title="Mail notifications" description="Where you hear about important new mail." href="/settings/notifications#categories" />
        <SettingsLink title="Addresses that lead to your profile" href="/settings/people#addresses" />
      </SettingsSection>
    </SettingsPage>
  );
}
