"use client";

import * as React from "react";
import { CalendarClock, FileText, Pencil, Send, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip } from "@/components/ui/tooltip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { useToast } from "@/components/ui/toast";
import type { DraftView } from "@/lib/inbox/model";
import { deleteDraftAction, sendDraftAction } from "@/app/(app)/inbox/actions";

/**
 * Drafts & Scheduled views: persisted drafts with edit, delete, and send-now.
 * A scheduled draft shows its dispatch time and can be sent immediately.
 */
export function DraftsView({
  drafts,
  scheduled,
  onCompose,
}: {
  drafts: DraftView[];
  scheduled: boolean;
  onCompose: (draft: DraftView) => void;
}) {
  const { toast } = useToast();
  const [deleting, setDeleting] = React.useState<DraftView | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);

  if (drafts.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-6 py-16 text-center">
        <span className="mx-auto flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-muted-foreground">
          <FileText className="size-5" aria-hidden="true" />
        </span>
        <p className="mt-3 text-sm font-medium text-foreground">
          {scheduled ? "Nothing scheduled" : "No drafts yet"}
        </p>
        <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-muted-foreground">
          {scheduled
            ? "Compose a message and choose Schedule — it dispatches automatically at the chosen time."
            : "Every unfinished message saves here. Start one with c, or reply from any conversation."}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
      <ul className="space-y-2">
        {drafts.map((draft) => (
          <li key={draft.id} className="rounded-xl border border-border bg-background p-4">
            <div className="flex items-start gap-3">
              <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface text-muted-foreground">
                {scheduled ? <CalendarClock className="size-4" aria-hidden="true" /> : <FileText className="size-4" aria-hidden="true" />}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-medium text-foreground">
                  {draft.subject || "(no subject)"}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  To {draft.to.join(", ") || "—"} · updated{" "}
                  {new Date(draft.updatedAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                </p>
                <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-subtle-foreground">
                  {draft.bodyPlain.replace(/\n+/g, " ").trim() || "Empty draft"}
                </p>
                {scheduled && draft.scheduledAt ? (
                  <p className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-2xs font-medium text-brand-700">
                    <CalendarClock className="size-3" aria-hidden="true" />
                    Sends {new Date(draft.scheduledAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </p>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Tooltip content="Edit draft">
                  <Button variant="ghost" size="icon-sm" aria-label="Edit draft" onClick={() => onCompose(draft)}>
                    <Pencil aria-hidden="true" />
                  </Button>
                </Tooltip>
                <Tooltip content={scheduled ? "Send now" : "Send draft"}>
                  <Button
                    variant="outline"
                    size="icon-sm"
                    aria-label="Send now"
                    loading={busyId === draft.id}
                    disabled={draft.to.length === 0}
                    onClick={async () => {
                      setBusyId(draft.id);
                      const result = await sendDraftAction(draft.id);
                      setBusyId(null);
                      toast({ title: result.ok ? "Sent" : "Send failed", description: result.message, variant: result.ok ? "success" : "danger" });
                    }}
                  >
                    {busyId === draft.id ? null : <Send aria-hidden="true" />}
                  </Button>
                </Tooltip>
                <Tooltip content="Delete draft">
                  <Button variant="ghost" size="icon-sm" aria-label="Delete draft" className="text-muted-foreground hover:bg-danger-50 hover:text-danger-600" onClick={() => setDeleting(draft)}>
                    <Trash2 aria-hidden="true" />
                  </Button>
                </Tooltip>
              </div>
            </div>
          </li>
        ))}
      </ul>

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => (open ? null : setDeleting(null))}
        tone="danger"
        title="Delete this draft?"
        description="The draft is removed permanently."
        confirmLabel="Delete draft"
        onConfirm={async () => {
          if (deleting) {
            const result = await deleteDraftAction(deleting.id);
            toast({ title: result.ok ? "Draft deleted" : "Couldn't delete", description: result.message, variant: result.ok ? "success" : "danger" });
          }
          setDeleting(null);
        }}
      />
    </div>
  );
}
