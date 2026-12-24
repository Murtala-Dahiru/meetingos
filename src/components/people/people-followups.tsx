"use client";

import * as React from "react";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useNow } from "@/components/inbox/shared";
import type { FollowUpView } from "@/lib/server/people/followups";
import { FollowUpRow } from "./follow-ups";
import { Section } from "./shared";

/** Every open follow-up with a person, by when it is due. */
export function PeopleFollowUps({ open, done, more }: { open: FollowUpView[]; done: FollowUpView[]; more: boolean }) {
  const now = useNow();
  const [showDone, setShowDone] = React.useState(false);
  const week = now + 7 * 86_400_000;
  const groupOf = (item: FollowUpView) => (item.status === "snoozed" ? "Snoozed" : item.overdue ? "Overdue" : !item.dueAt ? "No due date" : now && new Date(item.dueAt).getTime() <= week ? "Next 7 days" : "Later");
  const groups = ["Overdue", "Next 7 days", "Later", "No due date", "Snoozed"].map((title) => ({ title, items: open.filter((item) => groupOf(item) === title) })).filter((group) => group.items.length > 0);

  return (
    <div className="max-w-3xl space-y-8">
      {open.length === 0 ? <EmptyState icon={ListChecks} title="Nothing open" description="Follow-ups you add to a person show up here, in Inbox and on Home." /> : null}
      {groups.map((group) => (
        <Section key={group.title} title={group.title} action={<span className="text-caption tabular-nums text-muted-foreground">{group.items.length}</span>}>
          <ul className="divide-y">{group.items.map((item) => <FollowUpRow key={item.id} item={item} />)}</ul>
        </Section>
      ))}
      {more ? <p className="text-[13px] text-muted-foreground">Only the most urgent {open.length} are shown.</p> : null}
      {done.length > 0 ? (
        showDone ? (
          <Section title="Completed" action={<Button size="xs" variant="ghost" onClick={() => setShowDone(false)}>Hide</Button>}>
            <ul className="divide-y">{done.map((item) => <FollowUpRow key={item.id} item={item} />)}</ul>
          </Section>
        ) : (
          <Button size="sm" variant="outline" onClick={() => setShowDone(true)}>Show completed ({done.length})</Button>
        )
      ) : null}
    </div>
  );
}
