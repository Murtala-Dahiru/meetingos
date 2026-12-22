"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlarmClock, Check, ListChecks, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { ContactFollowUpEntry } from "@/lib/server/people/followups";
import { ContactAvatar, relativeDay } from "./shared";

/**
 * People follow-ups — the contact-linked slice of the canonical FollowUp
 * system, with complete/reopen through the same records Home uses.
 */
export function PeopleFollowUps({
  initialOpen,
  initialCompleted,
}: {
  initialOpen: ContactFollowUpEntry[];
  initialCompleted: ContactFollowUpEntry[];
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [open, setOpen] = React.useState(initialOpen);
  const [completed, setCompleted] = React.useState(initialCompleted);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  async function mutate(followUp: ContactFollowUpEntry, op: "complete-follow-up" | "reopen-follow-up") {
    if (busyId) return;
    setBusyId(followUp.id);
    try {
      const response = await fetch(`/api/people/${followUp.contactId}/ops`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ op, followUpId: followUp.id }),
      });
      const data = await response.json();
      if (data.ok) {
        if (op === "complete-follow-up") {
          setOpen((rows) => rows.filter((f) => f.id !== followUp.id));
          setCompleted((rows) => [{ ...followUp, status: "done" }, ...rows].slice(0, 20));
          toast({ title: "Follow-up completed", variant: "success" });
        } else {
          setCompleted((rows) => rows.filter((f) => f.id !== followUp.id));
          setOpen((rows) => [...rows, { ...followUp, status: "open" }]);
        }
        router.refresh();
      } else {
        toast({ title: "Couldn't update the follow-up", description: data.message, variant: "danger" });
      }
    } finally {
      setBusyId(null);
    }
  }

  if (open.length === 0 && completed.length === 0) {
    return (
      <EmptyState
        icon={ListChecks}
        title="No contact follow-ups yet"
        description="Open a person's profile and add a follow-up — it lives in the same system as your Home priorities and reminders."
      />
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="pt-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <AlarmClock className="size-4 text-muted-foreground" aria-hidden="true" />
            Open ({open.length})
          </h2>
          {open.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">All clear — nothing waiting on you.</p>
          ) : (
            <ul className="mt-3 divide-y">
              {open.map((followUp) => (
                <FollowUpRow key={followUp.id} followUp={followUp} busy={busyId === followUp.id} onComplete={() => void mutate(followUp, "complete-follow-up")} />
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      {completed.length > 0 && (
        <Card>
          <CardContent className="pt-5">
            <h2 className="text-sm font-semibold text-foreground">Recently completed</h2>
            <ul className="mt-3 divide-y">
              {completed.map((followUp) => (
                <FollowUpRow key={followUp.id} followUp={followUp} busy={busyId === followUp.id} onReopen={() => void mutate(followUp, "reopen-follow-up")} />
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function FollowUpRow({
  followUp,
  busy,
  onComplete,
  onReopen,
}: {
  followUp: ContactFollowUpEntry;
  busy: boolean;
  onComplete?: () => void;
  onReopen?: () => void;
}) {
  const done = followUp.status === "done";
  return (
    <li className="flex items-center gap-3 py-3">
      <ContactAvatar name={followUp.contactName || "?"} token={followUp.avatarToken} size="sm" />
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm font-medium", done ? "text-muted-foreground line-through" : "text-foreground")}>
          {followUp.title}
        </p>
        <p className="truncate text-xs text-subtle-foreground">
          <Link href={`/people/${followUp.contactId}`} className="hover:text-brand-700 hover:underline">
            {followUp.contactName}
          </Link>
          {" · "}
          {followUp.dueAt
            ? followUp.overdue
              ? `overdue · was ${relativeDay(followUp.dueAt)}`
              : `due ${relativeDay(followUp.dueAt)}`
            : "no due date"}
        </p>
      </div>
      {followUp.overdue && !done ? (
        <span className="shrink-0 rounded-full border border-danger-200 bg-danger-50 px-2 py-0 text-2xs font-medium text-danger-700">
          Overdue
        </span>
      ) : null}
      {onComplete ? (
        <Button variant="outline" size="sm" onClick={onComplete} disabled={busy} title="Mark complete">
          <Check aria-hidden="true" />
          <span className="hidden sm:inline">Complete</span>
        </Button>
      ) : null}
      {onReopen ? (
        <Button variant="ghost" size="sm" onClick={onReopen} disabled={busy}>
          <RotateCcw aria-hidden="true" />
          <span className="hidden sm:inline">Reopen</span>
        </Button>
      ) : null}
    </li>
  );
}
