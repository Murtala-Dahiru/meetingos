"use client";

import * as React from "react";
import { RelativeTime } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import { Drawer, DrawerBody, DrawerCloseButton, DrawerDescription, DrawerHeader, DrawerTitle } from "@/components/ui/drawer";
import { ErrorState } from "@/components/ui/error-state";
import { LocalTime } from "@/components/ui/local-time";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { BriefingInput, BriefingItem } from "@/lib/server/inbox/queries";

interface Briefing {
  narrative: string | null;
  facts: BriefingInput;
  generatedAt: string;
}

/** What needs attention now. Lists come from the mailbox; AI only adds the opening lines. */
export function BriefingDrawer({
  onClose,
  onOpenConversation,
  onOpenFollowUps,
}: {
  onClose: () => void;
  onOpenConversation: (id: string) => void;
  onOpenFollowUps: () => void;
}) {
  const [attempt, setAttempt] = React.useState(0);
  const [state, setState] = React.useState<{ briefing?: Briefing; error?: string }>({});
  const { briefing, error } = state;

  React.useEffect(() => {
    const controller = new AbortController();
    fetch("/api/inbox/ai/briefing", { method: "POST", signal: controller.signal })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as (Briefing & { ok: boolean; message?: string }) | null;
        setState(body?.ok ? { briefing: body } : { error: body?.message ?? "The briefing couldn't be loaded." });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ error: "The briefing couldn't be loaded. Check your connection." });
      });
    return () => controller.abort();
  }, [attempt]);

  const facts = briefing?.facts;
  const stale = facts?.accounts.filter((account) => account.isStale) ?? [];
  const quiet = facts && !facts.priority.length && !facts.needingResponse.length && !facts.dueFollowUps.length;

  return (
    <Drawer open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DrawerHeader>
        <div>
          <DrawerTitle>Briefing</DrawerTitle>
          <DrawerDescription>
            {briefing ? (
              <>
                As of <LocalTime iso={briefing.generatedAt} options={{ hour: "numeric", minute: "2-digit" }} />, {facts!.unread} unread
              </>
            ) : (
              "What needs your attention now"
            )}
          </DrawerDescription>
        </div>
        <DrawerCloseButton />
      </DrawerHeader>
      <DrawerBody>
        {error ? (
          <ErrorState
            title="No briefing"
            description={error}
            onRetry={() => {
              setState({});
              setAttempt(attempt + 1);
            }}
          />
        ) : !facts ? (
          <div className="space-y-3" role="status" aria-label="Preparing your briefing">
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="mt-6 h-14 w-full" />
            <Skeleton className="h-14 w-full" />
          </div>
        ) : (
          <div className="space-y-6">
            {stale.length > 0 ? (
              <p className="rounded-lg bg-warning-50 px-3 py-2 text-[13px] text-warning-700">
                May be out of date:{" "}
                {stale.map((account, index) => (
                  <React.Fragment key={account.emailAddress}>
                    {index > 0 ? ", " : ""}
                    {account.emailAddress}
                    {account.lastSyncAt ? (
                      <>
                        {" "}
                        (last updated <RelativeTime iso={account.lastSyncAt} />)
                      </>
                    ) : (
                      " (not imported yet)"
                    )}
                  </React.Fragment>
                ))}
              </p>
            ) : null}
            {briefing.narrative ? (
              <div>
                <p className="whitespace-pre-wrap text-body leading-[1.6] text-foreground">{briefing.narrative}</p>
                <p className="mt-1.5 text-caption text-subtle-foreground">Written by AI from the lists below.</p>
              </div>
            ) : null}
            {quiet ? <p className="text-body text-muted-foreground">Nothing needs you right now.</p> : null}
            <Items title="Waiting for your reply" items={facts.needingResponse} onOpen={onOpenConversation} />
            <Items title="Priority" items={facts.priority} onOpen={onOpenConversation} />
            {facts.dueFollowUps.length > 0 ? (
              <section aria-label="Follow-ups due">
                <h3 className="text-[13px] font-semibold text-foreground">Follow-ups due</h3>
                <ul className="mt-1.5 divide-y divide-border border-y border-border">
                  {facts.dueFollowUps.map((item) => (
                    <li key={item.id} className="flex items-baseline gap-3 py-2.5 text-[13px]">
                      <span className="min-w-0 flex-1 text-foreground">{item.title}</span>
                      <span className={cn("shrink-0 text-caption", item.isOverdue ? "font-medium text-danger-700" : "text-subtle-foreground")}>
                        {item.isOverdue ? "Overdue, " : ""}
                        <LocalTime iso={item.dueAt} options={{ weekday: "short", hour: "numeric", minute: "2-digit" }} />
                      </span>
                    </li>
                  ))}
                </ul>
                <Button variant="ghost" size="xs" className="-ml-2 mt-2" onClick={onOpenFollowUps}>
                  Open follow-ups
                </Button>
              </section>
            ) : null}
          </div>
        )}
      </DrawerBody>
    </Drawer>
  );
}

function Items({ title, items, onOpen }: { title: string; items: BriefingItem[]; onOpen: (id: string) => void }) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3 className="text-[13px] font-semibold text-foreground">{title}</h3>
      <ul className="mt-1.5 divide-y divide-border border-y border-border">
        {items.map((item) => (
          <li key={item.conversationId}>
            <button
              type="button"
              onClick={() => onOpen(item.conversationId)}
              className="block w-full py-2.5 text-left transition-colors hover:bg-surface-strong/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand-500/60"
            >
              <span className="block truncate text-[13px] font-medium text-foreground">{item.subject || "(no subject)"}</span>
              <span className="block truncate text-caption text-muted-foreground">
                {item.senderName}
                {item.reason ? `. ${item.reason}` : ""}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
