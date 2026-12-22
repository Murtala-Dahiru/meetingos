"use client";

import * as React from "react";
import { BellOff, CalendarClock, CheckCheck, ListChecks, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { FollowUpView } from "@/lib/inbox/model";
import { createFollowUpAction, updateFollowUpAction, confirmFollowUpAction } from "@/app/(app)/inbox/actions";

/**
 * Follow-ups view (Part 4.4): confirmed commitments, AI-suggested candidates,
 * and manual reminders in one auditable list. Suggestions stay visually
 * distinct until the user confirms them.
 */
export function FollowUpsView({ followUps }: { followUps: FollowUpView[] }) {
  const { toast } = useToast();
  const [title, setTitle] = React.useState("");
  const [dueAt, setDueAt] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const confirmed = followUps.filter((item) => item.origin !== "ai-suggested");
  const suggested = followUps.filter((item) => item.origin === "ai-suggested");

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <section aria-label="Create a follow-up" className="rounded-xl border border-border bg-background p-4">
        <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">
          <Plus className="size-3" aria-hidden="true" />
          New reminder
        </p>
        <form
          className="mt-2.5 flex flex-col gap-2 sm:flex-row"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!title.trim()) return;
            setCreating(true);
            const result = await createFollowUpAction({
              title,
              dueAtIso: dueAt ? new Date(dueAt).toISOString() : null,
            });
            setCreating(false);
            if (result.ok) {
              setTitle("");
              setDueAt("");
            }
            toast({ title: result.ok ? "Follow-up created" : "Couldn't create", description: result.message, variant: result.ok ? "success" : "danger" });
          }}
        >
          <Input
            aria-label="Follow-up title"
            placeholder="e.g. Send the revised proposal to Sarah"
            className="h-9 flex-1"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
          />
          <input
            type="datetime-local"
            aria-label="Due date"
            className="h-9 rounded-lg border border-border-strong bg-background px-2.5 text-[13px] text-foreground"
            value={dueAt}
            onChange={(event) => setDueAt(event.target.value)}
          />
          <Button type="submit" size="sm" className="h-9" loading={creating} disabled={!title.trim()}>
            Add
          </Button>
        </form>
      </section>

      <Section title="Confirmed commitments & reminders" items={confirmed} />
      <Section title="Suggested by MeetingOS" items={suggested} suggested />

      {followUps.length === 0 ? (
        <div className="mt-8 rounded-xl border border-border bg-background px-6 py-12 text-center">
          <span className="mx-auto flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground">
            <ListChecks className="size-5" aria-hidden="true" />
          </span>
          <p className="mt-3 text-sm font-medium text-foreground">No follow-ups yet</p>
          <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
            Commitments you make in email are detected automatically and appear here as suggestions —
            they only become real once you confirm them.
          </p>
        </div>
      ) : null}
    </div>
  );
}

function Section({ title, items, suggested = false }: { title: string; items: FollowUpView[]; suggested?: boolean }) {
  const { toast } = useToast();
  if (items.length === 0) return null;

  return (
    <section aria-label={title} className="mt-6">
      <p className="text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">{title}</p>
      <ul className="mt-2 space-y-2">
        {items.map((item) => (
          <li key={item.id} className={cn("rounded-xl border bg-background p-3.5", suggested ? "border-dashed border-border-strong" : "border-border")}>
            <div className="flex items-start gap-2.5">
              <span
                className={cn(
                  "mt-0.5 shrink-0 rounded-full px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide",
                  item.origin === "confirmed"
                    ? "bg-success-100 text-success-700"
                    : item.origin === "user"
                      ? "bg-brand-100 text-brand-700"
                      : "bg-surface-strong text-muted-foreground",
                )}
              >
                {item.origin === "confirmed" ? "Confirmed" : item.origin === "user" ? "Yours" : "Suggested"}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-[13px] font-medium leading-snug text-foreground">{item.title}</p>
                {item.detail ? <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{item.detail}</p> : null}
                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-subtle-foreground">
                  {item.dueAt ? (
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="size-3" aria-hidden="true" />
                      {new Date(item.dueAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    </span>
                  ) : null}
                  {item.conversationId ? (
                    <a href={`/inbox?c=${item.conversationId}`} className="text-brand-600 hover:text-brand-700">
                      {item.conversationSubject ?? "Open conversation"} →
                    </a>
                  ) : null}
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                {item.origin === "ai-suggested" ? (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={async () => {
                      await confirmFollowUpAction(item.id);
                      toast({ title: "Commitment confirmed", variant: "success" });
                    }}
                  >
                    <CheckCheck aria-hidden="true" />
                    Confirm
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={async () => {
                    await updateFollowUpAction(item.id, { status: "done", completionNotes: "Completed from the follow-up list." });
                    toast({ title: "Completed", variant: "success" });
                  }}
                >
                  Complete
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={async () => {
                    await updateFollowUpAction(item.id, { status: "snoozed", snoozedUntilIso: new Date(Date.now() + 86_400_000).toISOString() });
                    toast({ title: "Snoozed until tomorrow", variant: "info" });
                  }}
                >
                  <CalendarClock aria-hidden="true" />
                  Tomorrow
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  aria-label="Dismiss"
                  onClick={async () => {
                    await updateFollowUpAction(item.id, { status: "dismissed" });
                    toast({ title: "Dismissed", variant: "info" });
                  }}
                >
                  <BellOff aria-hidden="true" />
                </Button>
              </div>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
