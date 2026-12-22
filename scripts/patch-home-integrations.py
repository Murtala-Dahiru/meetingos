#!/usr/bin/env python3
"""Patch HomeView + HomePage + IntegrationsView for Phase 2 live surfaces."""
import re

# ── 1. HomeView: optional inbox snapshot prop + live card ────────────────────
p = "src/components/modules/home-view.tsx"
s = open(p).read()

s = s.replace(
    'export function HomeView() {',
    'export function HomeView({ inbox }: { inbox?: InboxSnapshot | null }) {',
)

# import the snapshot type (append after the preferences import)
s = s.replace(
    'import { usePreferences } from "@/lib/preferences";',
    'import { usePreferences } from "@/lib/preferences";\nimport type { InboxSnapshot } from "@/lib/inbox/contracts";',
    1,
)

live_card = '''        {inbox && inbox.accountsConnected > 0 ? (
          <Card className="border-brand-200 bg-brand-50/40">
            <CardHeader>
              <CardTitle>Universal Inbox — live</CardTitle>
              <Badge className="w-fit" tone="brand">
                Phase 2
              </Badge>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-3 gap-3 text-center">
                <div>
                  <p className="text-lg font-semibold tabular-nums text-foreground">{inbox.unreadCount}</p>
                  <p className="text-xs text-muted-foreground">unread</p>
                </div>
                <div>
                  <p className="text-lg font-semibold tabular-nums text-foreground">{inbox.priorityCount}</p>
                  <p className="text-xs text-muted-foreground">priority</p>
                </div>
                <div>
                  <p className="text-lg font-semibold tabular-nums text-foreground">{inbox.openFollowUps}</p>
                  <p className="text-xs text-muted-foreground">follow-ups</p>
                </div>
              </div>
              <Link
                href="/inbox"
                className="mt-4 inline-flex h-8 items-center rounded-lg bg-brand-600 px-3 text-[13px] font-medium text-white shadow-xs transition-colors hover:bg-brand-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2"
              >
                Open the inbox
                <ArrowRight className="size-3.5" aria-hidden="true" />
              </Link>
            </CardContent>
          </Card>
        ) : null}

          <Card>
            <CardHeader>
              <CardTitle>Today</CardTitle>'''

s = s.replace('''        <div className="min-w-0 flex-1 space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Today</CardTitle>''',
    '''        <div className="min-w-0 flex-1 space-y-4">
''' + live_card, 1)

# Follow-ups card: real counts when live
s = s.replace('''            <CardContent>
              <EmptyState
                icon={ListChecks}
                title="No open follow-ups"
                description="Commitments from your meetings and threads will be tracked here until they're done."
              />
            </CardContent>''',
    '''            <CardContent>
              {inbox && (inbox.openFollowUps > 0 || inbox.suggestedFollowUps > 0) ? (
                <div className="space-y-2">
                  {inbox.openFollowUps > 0 ? (
                    <Link href="/inbox?view=follow-ups" className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2 text-sm transition-colors hover:border-brand-300">
                      <span className="text-foreground">{inbox.openFollowUps} open commitment{inbox.openFollowUps === 1 ? "" : "s"}</span>
                      <ArrowRight className="size-3.5 text-subtle-foreground" aria-hidden="true" />
                    </Link>
                  ) : null}
                  {inbox.suggestedFollowUps > 0 ? (
                    <Link href="/inbox?view=follow-ups" className="flex items-center justify-between rounded-lg border border-dashed border-border-strong bg-background px-3 py-2 text-sm transition-colors hover:border-brand-300">
                      <span className="text-muted-foreground">{inbox.suggestedFollowUps} suggested — confirm or dismiss</span>
                      <ArrowRight className="size-3.5 text-subtle-foreground" aria-hidden="true" />
                    </Link>
                  ) : null}
                </div>
              ) : (
                <EmptyState
                  icon={ListChecks}
                  title="No open follow-ups"
                  description="Commitments from your meetings and threads will be tracked here until they're done."
                />
              )}
            </CardContent>''', 1)

open(p, "w").write(s)
print("home-view patched")

# ── 2. HomePage: server fetch of the snapshot ───────────────────────────────
p = "src/app/(app)/home/page.tsx"
open(p, "w").write('''import type { Metadata } from "next";
import { HomeView } from "@/components/modules/home-view";
import { getSessionUser } from "@/lib/server/session";
import { getInboxSnapshotForHome } from "@/lib/server/inbox/queries";

export const metadata: Metadata = {
  title: "Home",
  description: "Your day, assembled — agenda, priorities, and follow-ups in one view.",
};

export default async function HomePage() {
  const user = await getSessionUser();
  const inbox = user ? await getInboxSnapshotForHome(user.id) : null;
  return <HomeView inbox={inbox} />;
}
''')
print("home page patched")

# ── 3. IntegrationsView: connected accounts section ─────────────────────────
p = "src/components/settings/integrations-view.tsx"
s = open(p).read()
s = s.replace(
    'export function IntegrationsView() {\n  return (\n    <div className="space-y-6">',
    '''export function IntegrationsView({ accounts = [] }: { accounts?: AccountView[] }) {
  return (
    <div className="space-y-6">
      {accounts.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Connected accounts — live in the Universal Inbox</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {accounts.map((account) => (
              <div key={account.id} className="flex items-center gap-3 rounded-xl border border-border p-3">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-brand-600 text-xs font-semibold text-white">
                  {account.displayName.slice(0, 1).toUpperCase()}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium text-foreground">{account.displayName}</p>
                  <p className="text-xs text-subtle-foreground">
                    {account.provider === "dev" ? "Development mailbox — sample data, clearly labeled" : account.emailAddress}
                    {account.unreadCount > 0 ? ` · ${account.unreadCount} unread` : ""}
                    {account.lastSyncAt ? ` · synced ${new Date(account.lastSyncAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}` : ""}
                  </p>
                </div>
                <Link
                  href="/inbox"
                  className="inline-flex h-8 shrink-0 items-center rounded-lg border border-border-strong bg-background px-3 text-[13px] font-medium shadow-xs transition-colors hover:bg-surface"
                >
                  Open inbox
                </Link>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : null}'''
)
s = s.replace(
    'import { integrations } from "@/lib/config";',
    'import { integrations } from "@/lib/config";\nimport type { AccountView } from "@/lib/inbox/model";'
)
open(p, "w").write(s)
print("integrations view patched")

# ── 4. Integrations page: fetch accounts server-side ────────────────────────
p = "src/app/(app)/settings/integrations/page.tsx"
open(p, "w").write('''import type { Metadata } from "next";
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
''')
print("integrations page patched")
