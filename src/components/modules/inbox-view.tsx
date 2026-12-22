"use client";

import * as React from "react";
import Link from "next/link";
import { Inbox, ListChecks, Mail, RefreshCw, Sparkles, Video } from "lucide-react";
import { PageContainer, PageHeader } from "@/components/app/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { IntegrationDisconnected } from "@/components/ui/integration-disconnected";
import { SegmentedControl } from "@/components/ui/segmented";
import { Tooltip } from "@/components/ui/tooltip";
import { useToast } from "@/components/ui/toast";
import { integrations } from "@/lib/config";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

type InboxScope = "all" | "email" | "chat";

const capabilities = [
  {
    icon: Sparkles,
    title: "AI summaries",
    body: "Long threads condensed to what you need to act on.",
  },
  {
    icon: Mail,
    title: "Reply drafts",
    body: "Drafts in your voice, one click from sent.",
  },
  {
    icon: ListChecks,
    title: "Follow-up tracking",
    body: "Commitments resurface themselves until they're done.",
  },
];

export function InboxView() {
  const { toast } = useToast();
  const [scope, setScope] = React.useState<InboxScope>("all");
  const [refreshing, setRefreshing] = React.useState(false);

  const emailIntegrations = integrations.filter((item) => item.category === "Email");
  const chatIntegrations = integrations.filter((item) => item.category === "Chat");

  function handleRefresh() {
    setRefreshing(true);
    // Honest local behavior: nothing syncs yet, and we say so.
    window.setTimeout(() => {
      setRefreshing(false);
      toast({
        title: "No new messages",
        description: "Inbox sync starts the moment your connected accounts go live.",
        variant: "info",
      });
    }, 800);
  }

  return (
    <PageContainer>
      <PageHeader
        title="Universal Inbox"
        description="Every conversation — email, chat, and follow-ups — in one triage queue."
        actions={
          <>
            <SegmentedControl
              aria-label="Inbox scope"
              value={scope}
              onValueChange={setScope}
              options={[
                { value: "all", label: "All" },
                { value: "email", label: "Email" },
                { value: "chat", label: "Chat" },
              ]}
            />
            <Button variant="outline" size="sm" loading={refreshing} onClick={handleRefresh}>
              {refreshing ? null : <RefreshCw aria-hidden="true" />}
              Refresh
            </Button>
          </>
        }
      />

      <div className="mt-8 space-y-4">
        {scope === "all" ? (
          <Card>
            <CardContent className="pt-6">
              <EmptyState
                icon={Inbox}
                title="Your inbox is ready and waiting"
                description="Once Gmail, Outlook, and Slack connect, every thread arrives here — with AI summaries, reply drafts, and follow-up tracking built in."
                actions={
                  <Link
                    href={routes.settings.integrations}
                    className={cn(
                      buttonVariants({ variant: "outline", size: "sm" }),
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
                    )}
                  >
                    View planned integrations
                  </Link>
                }
              />
            </CardContent>
          </Card>
        ) : null}

        {scope === "email"
          ? emailIntegrations.map((integration) => (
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
            ))
          : null}

        {scope === "chat"
          ? chatIntegrations.map((integration) => (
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
            ))
          : null}
      </div>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle>What arrives with the inbox</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="grid gap-5 sm:grid-cols-3">
            {capabilities.map((capability) => (
              <div key={capability.title}>
                <span className="flex size-9 items-center justify-center rounded-lg border bg-surface text-muted-foreground">
                  <capability.icon className="size-4.5" aria-hidden="true" />
                </span>
                <p className="mt-3 text-sm font-medium text-foreground">{capability.title}</p>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {capability.body}
                </p>
              </div>
            ))}
          </div>
          <p className="mt-6 flex items-center gap-2 border-t pt-5 text-xs text-subtle-foreground">
            <Video className="size-3.5" aria-hidden="true" />
            Meeting follow-ups flow into the same queue — one place to stay caught up.
          </p>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
