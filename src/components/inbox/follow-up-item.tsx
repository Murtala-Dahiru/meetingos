"use client";

import * as React from "react";
import { AlarmClock, Check, MoreHorizontal, Pencil, X } from "lucide-react";
import { confirmFollowUpAction, updateFollowUpAction, type ActionResult } from "@/app/(app)/inbox/actions";
import type { FollowUpDraft } from "@/components/inbox/follow-up-dialog";
import { OriginLabel, timePresets, useNow } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LocalTime } from "@/components/ui/local-time";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import type { FollowUpView } from "@/lib/inbox/model";

/**
 * One follow-up. Suggestions need a decision (Add or Dismiss) before they count
 * as commitments; confirmed items can be completed, edited, snoozed, dismissed.
 */
export function FollowUpItem({
  item,
  onDialog,
  onOpenConversation,
}: {
  item: FollowUpView;
  onDialog: (draft: FollowUpDraft) => void;
  /** Omitted inside the conversation itself. */
  onOpenConversation?: (id: string) => void;
}) {
  const { toast } = useToast();
  const now = useNow();
  const [pending, startTransition] = React.useTransition();
  const suggested = item.origin === "ai-suggested";
  const done = item.status === "done";
  const overdue = !done && !suggested && item.dueAt !== null && now > 0 && new Date(item.dueAt).getTime() < now;

  const run = (action: () => Promise<ActionResult>, success: string) =>
    startTransition(async () => {
      const result = await action().catch(() => ({ ok: false, message: "You appear to be offline." }));
      toast(result.ok ? { title: success, variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    });

  return (
    <li className={cn("flex items-start gap-3 py-3 transition-opacity", pending && "opacity-50")} aria-busy={pending}>
      {suggested ? null : (
        <button
          type="button"
          role="checkbox"
          aria-checked={done}
          aria-label={done ? `Reopen ${item.title}` : `Complete ${item.title}`}
          disabled={pending}
          onClick={() =>
            done
              ? run(() => updateFollowUpAction(item.id, { status: "open" }), "Follow-up reopened")
              : onDialog({ mode: "complete", item })
          }
          className={cn(
            "relative mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border transition-colors before:absolute before:-inset-3",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
            done ? "border-success-600 bg-success-600 text-white" : "border-border-strong hover:border-success-600",
          )}
        >
          {done ? <Check className="size-3" strokeWidth={3} aria-hidden="true" /> : null}
        </button>
      )}
      <div className="min-w-0 flex-1">
        <p className={cn("text-body text-foreground", done && "text-muted-foreground line-through")}>{item.title}</p>
        {item.detail ? <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">{item.detail}</p> : null}
        {item.completionNotes ? <p className="mt-0.5 text-[13px] text-muted-foreground">Note: {item.completionNotes}</p> : null}
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-subtle-foreground">
          <OriginLabel origin={item.origin} />
          {item.dueAt ? (
            <span className={cn(overdue && "font-medium text-danger-700")}>
              {overdue ? "Overdue, " : "Due "}
              <LocalTime iso={item.dueAt} options={{ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} />
            </span>
          ) : null}
          {item.status === "snoozed" ? <span>Snoozed</span> : null}
          {onOpenConversation && item.conversationId ? (
            <button
              type="button"
              onClick={() => onOpenConversation(item.conversationId!)}
              className="max-w-full truncate rounded text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
            >
              {item.conversationSubject || "Open conversation"}
            </button>
          ) : null}
        </p>
        {suggested ? (
          <div className="mt-2 flex gap-2">
            <Button variant="outline" size="xs" disabled={pending} onClick={() => run(() => confirmFollowUpAction(item.id), "Added to your follow-ups")}>
              <Check aria-hidden="true" />
              Add
            </Button>
            <Button variant="ghost" size="xs" disabled={pending} onClick={() => run(() => updateFollowUpAction(item.id, { status: "dismissed" }), "Suggestion dismissed")}>
              Dismiss
            </Button>
          </div>
        ) : null}
      </div>
      {suggested || done ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-xs" className="max-md:size-10" aria-label={`Options for ${item.title}`} disabled={pending}>
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={() => onDialog({ mode: "edit", item })}>
              <Pencil aria-hidden="true" />
              Edit
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <SnoozeItems
              onSelect={(at) =>
                run(() => updateFollowUpAction(item.id, { status: "snoozed", snoozedUntilIso: at.toISOString() }), "Follow-up snoozed")
              }
            />
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => run(() => updateFollowUpAction(item.id, { status: "dismissed" }), "Follow-up dismissed")}>
              <X aria-hidden="true" />
              Dismiss
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}

function SnoozeItems({ onSelect }: { onSelect: (at: Date) => void }) {
  const [presets] = React.useState(() => timePresets());
  return presets.map(({ label, at }) => (
    <DropdownMenuItem key={label} onSelect={() => onSelect(at)}>
      <AlarmClock aria-hidden="true" />
      {label}
    </DropdownMenuItem>
  ));
}
