"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlarmClock, ArrowRight, CheckSquare, Clock, ListTodo } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { ContactCommitments, CommitmentEntry } from "@/lib/server/people/commitments";
import { contactOp, relativeDay } from "./shared";

/**
 * Commitments tab (Part 10) — what's open between you and this person, from
 * canonical sources only: meeting actions (ownership-matched), your
 * follow-ups about them, blocked items waiting on someone. Status changes
 * write through the canonical records.
 */
export function ProfileCommitmentsTab({
  commitments,
  contactId,
  onChanged,
}: {
  commitments: ContactCommitments | null;
  contactId: string;
  onChanged: () => void;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [busyKey, setBusyKey] = React.useState<string | null>(null);

  if (!commitments) {
    return <EmptyState icon={ListTodo} title="Commitments unavailable" description="Try again in a moment." />;
  }

  const anyOpen =
    commitments.iOwe.length + commitments.theyOwe.length + commitments.waiting.length + commitments.openFollowUps.length > 0;

  async function completeFollowUp(entry: CommitmentEntry) {
    if (busyKey) return;
    setBusyKey(entry.key);
    try {
      const result = await contactOp(contactId, { op: "complete-follow-up", followUpId: entry.id });
      if (result.ok) {
        toast({ title: "Follow-up completed", variant: "success" });
        onChanged();
        router.refresh();
      } else {
        toast({ title: "Couldn't complete", description: result.message, variant: "danger" });
      }
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-6">
      {!anyOpen && commitments.completed.length === 0 ? (
        <EmptyState
          icon={ListTodo}
          title="Nothing open between you"
          description="Meeting actions either of you owns, and your follow-ups about this person, will appear here."
        />
      ) : (
        <>
          <div className="grid gap-6 lg:grid-cols-2">
            {/* I owe them */}
            <CommitmentCard
              title="I owe them"
              description="Your commitments from meetings with this person, plus your follow-ups about them."
              icon={ArrowRight}
              entries={commitments.iOwe}
              busyKey={busyKey}
              onComplete={completeFollowUp}
            />
            {/* They owe me */}
            <CommitmentCard
              title="They owe me"
              description="Actions this person owns, from meetings you can access."
              icon={ArrowRight}
              entries={commitments.theyOwe}
              busyKey={busyKey}
              flip
            />
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Waiting */}
            <CommitmentCard
              title="Waiting for response"
              description="Blocked actions and snoozed follow-ups — moving again needs someone else first."
              icon={Clock}
              entries={commitments.waiting}
              busyKey={busyKey}
              muted
            />
            {/* Completed */}
            <CommitmentCard
              title="Completed"
              description="Recently closed items."
              icon={CheckSquare}
              entries={commitments.completed}
              busyKey={busyKey}
              muted
            />
          </div>
        </>
      )}
    </div>
  );
}

function CommitmentCard({
  title,
  description,
  icon: Icon,
  entries,
  busyKey,
  onComplete,
  flip = false,
  muted = false,
}: {
  title: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  entries: CommitmentEntry[];
  busyKey: string | null;
  onComplete?: (entry: CommitmentEntry) => void;
  flip?: boolean;
  muted?: boolean;
}) {
  return (
    <Card>
      <CardContent className="pt-5">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
          <Icon className={cn("size-4", muted ? "text-subtle-foreground" : "text-muted-foreground")} aria-hidden="true" />
          {title}
          <span className="ml-1 rounded-full border border-border bg-surface px-1.5 text-2xs font-medium tabular-nums text-muted-foreground">
            {entries.length}
          </span>
        </h2>
        <p className="mt-1 text-xs text-subtle-foreground">{description}</p>
        {entries.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">Nothing here right now.</p>
        ) : (
          <ul className="mt-3 divide-y">
            {entries.map((entry) => (
              <li key={entry.key} className="flex items-start gap-3 py-3">
                <div className="min-w-0 flex-1">
                  <p className={cn("text-sm font-medium", entry.overdue ? "text-foreground" : "text-foreground")}>
                    {entry.title}
                    {entry.overdue ? (
                      <span className="ml-2 rounded-full border border-danger-200 bg-danger-50 px-1.5 py-0 text-2xs font-medium text-danger-700">
                        Overdue
                      </span>
                    ) : null}
                  </p>
                  {entry.detail ? <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{entry.detail}</p> : null}
                  <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-2xs text-subtle-foreground">
                    {flip ? <ArrowRight className="size-3 rotate-180" aria-hidden="true" /> : <ArrowRight className="size-3" aria-hidden="true" />}
                    <span>{entry.ownerName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.dueAt ? `due ${relativeDay(entry.dueAt)}` : "no due date"}</span>
                    <span aria-hidden="true">·</span>
                    <span>{entry.source}</span>
                    {entry.meetingRecordId ? (
                      <>
                        <span aria-hidden="true">·</span>
                        <Link href={`/meetings/${entry.meetingRecordId}?tab=actions`} className="font-medium text-brand-700 hover:underline">
                          {entry.meetingTitle}
                        </Link>
                      </>
                    ) : null}
                  </p>
                </div>
                {onComplete && entry.kind === "follow-up" ? (
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    disabled={busyKey === entry.key}
                    onClick={() => onComplete(entry)}
                  >
                    <AlarmClock className="hidden" aria-hidden="true" />
                    Complete
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
