"use client";

import Link from "next/link";

import { Blocks } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { IntegrationDisconnected } from "@/components/ui/integration-disconnected";
import { Tooltip } from "@/components/ui/tooltip";
import { integrations } from "@/lib/config";
import type { AccountView } from "@/lib/inbox/model";

export function IntegrationsView({ accounts = [] }: { accounts?: AccountView[] }) {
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
      ) : null}
      <div className="grid gap-4 lg:grid-cols-2">
        {integrations.map((integration) => (
          <IntegrationDisconnected
            key={integration.id}
            name={integration.name}
            icon={integration.icon}
            description={integration.description}
            action={
              <Tooltip content="Available when integrations launch">
                <Button variant="outline" size="sm" disabled>
                  Connect
                </Button>
              </Tooltip>
            }
          />
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle>First-party, no connection required</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand-200 bg-brand-50 text-brand-600">
              <Blocks className="size-4.5" aria-hidden="true" />
            </span>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-medium text-foreground">MeetingOS native</p>
                <Badge variant="brand">First-party</Badge>
              </div>
              <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                Video meetings, scheduling, and AI memory are built in. They work on their own —
                integrations simply bring your existing accounts alongside.
              </p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
