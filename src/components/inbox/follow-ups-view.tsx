"use client";

import * as React from "react";
import { ListChecks, Plus } from "lucide-react";
import { FollowUpDialog, type FollowUpDraft } from "@/components/inbox/follow-up-dialog";
import { FollowUpItem } from "@/components/inbox/follow-up-item";
import { useNow } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { minuteOfDay } from "@/lib/display-clock";
import type { FollowUpView } from "@/lib/inbox/model";

/** Commitments by urgency, with suggestions kept apart until the user decides. */
export function FollowUpsView({ followUps, onOpenConversation }: { followUps: FollowUpView[]; onOpenConversation: (id: string) => void }) {
  const [dialog, setDialog] = React.useState<FollowUpDraft | null>(null);
  const now = useNow();
  const endOfToday = now ? minuteOfDay(new Date(now), 1, 0).getTime() - 1 : 0;
  const open = followUps.filter((item) => item.status !== "done");
  const mine = open.filter((item) => item.origin !== "ai-suggested");
  const active = mine.filter((item) => item.status !== "snoozed");
  const due = (item: FollowUpView) => (item.dueAt ? new Date(item.dueAt).getTime() : null);

  const groups: [string, FollowUpView[], string?][] = [
    ["Overdue", active.filter((item) => due(item) !== null && due(item)! < now)],
    ["Today", active.filter((item) => due(item) !== null && due(item)! >= now && due(item)! <= endOfToday)],
    ["Upcoming", active.filter((item) => due(item) !== null && due(item)! > endOfToday)],
    ["No date", active.filter((item) => due(item) === null)],
    ["Suggested", open.filter((item) => item.origin === "ai-suggested"), "Found in your messages. They count only once you add them."],
    ["Snoozed", mine.filter((item) => item.status === "snoozed")],
    ["Completed", followUps.filter((item) => item.status === "done"), "Last 14 days"],
  ];

  return (
    <div className="mx-auto max-w-3xl px-4 py-5 sm:px-8">
      <div className="flex justify-end">
        <Button size="sm" variant="outline" className="max-md:h-10" onClick={() => setDialog({ mode: "create" })}>
          <Plus aria-hidden="true" />
          New follow-up
        </Button>
      </div>
      {followUps.length === 0 ? (
        <EmptyState icon={ListChecks} title="No follow-ups" description="Add one from any conversation. Promises found in your messages are suggested here for you to decide." />
      ) : now === 0 ? null : (
        groups.map(([title, items, hint]) =>
          items.length === 0 ? null : (
            <section key={title} aria-label={title} className="mt-5 first-of-type:mt-2">
              <h2 className="text-[13px] font-semibold text-foreground">
                {title} <span className="font-normal tabular-nums text-subtle-foreground">{items.length}</span>
              </h2>
              {hint ? <p className="text-caption text-subtle-foreground">{hint}</p> : null}
              <ul className="mt-1.5 divide-y divide-border border-y border-border">
                {items.map((item) => (
                  <FollowUpItem key={item.id} item={item} onDialog={setDialog} onOpenConversation={onOpenConversation} />
                ))}
              </ul>
            </section>
          ),
        )
      )}
      {dialog ? <FollowUpDialog draft={dialog} onClose={() => setDialog(null)} /> : null}
    </div>
  );
}
