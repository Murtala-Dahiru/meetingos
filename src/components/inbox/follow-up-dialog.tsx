"use client";

import * as React from "react";
import { createFollowUpAction, updateFollowUpAction } from "@/app/(app)/inbox/actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { fromLocalInput, toLocalInput } from "@/lib/display-clock";
import type { FollowUpView } from "@/lib/inbox/model";

export type FollowUpDraft =
  | { mode: "create"; title?: string; detail?: string; conversationId?: string | null }
  | { mode: "edit"; item: FollowUpView }
  | { mode: "complete"; item: FollowUpView };

/** Create, edit, or complete (with an optional note) one follow-up. */
export function FollowUpDialog({ draft, onClose }: { draft: FollowUpDraft; onClose: () => void }) {
  const { toast } = useToast();
  const item = draft.mode === "create" ? null : draft.item;
  const [title, setTitle] = React.useState(item?.title ?? (draft.mode === "create" ? (draft.title ?? "") : ""));
  const [detail, setDetail] = React.useState(item?.detail ?? (draft.mode === "create" ? (draft.detail ?? "") : ""));
  const [due, setDue] = React.useState(item?.dueAt ? toLocalInput(new Date(item.dueAt)) : "");
  const [notes, setNotes] = React.useState(item?.completionNotes ?? "");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);
    const dueAtIso = fromLocalInput(due)?.toISOString() ?? null;
    const result = await (
      draft.mode === "create"
        ? createFollowUpAction({ title, detail: detail || null, dueAtIso, conversationId: draft.conversationId })
        : draft.mode === "edit"
          ? updateFollowUpAction(draft.item.id, { title, detail: detail || null, dueAtIso })
          : updateFollowUpAction(draft.item.id, { status: "done", completionNotes: notes })
    ).catch(() => ({ ok: false, message: "You appear to be offline." }));
    setSaving(false);
    if (!result.ok) return setError(result.message ?? "That didn't work. Try again.");
    toast({
      title: draft.mode === "create" ? "Follow-up added" : draft.mode === "edit" ? "Follow-up updated" : "Follow-up completed",
      variant: "success",
    });
    onClose();
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent aria-describedby={undefined} className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {draft.mode === "create" ? "New follow-up" : draft.mode === "edit" ? "Edit follow-up" : "Complete follow-up"}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {draft.mode === "complete" ? (
            <>
              <p className="text-body text-foreground">{draft.item.title}</p>
              <Labelled label="Note (optional)">
                <Textarea autoFocus value={notes} maxLength={2000} onChange={(event) => setNotes(event.target.value)} placeholder="How it was resolved" />
              </Labelled>
            </>
          ) : (
            <>
              <Labelled label="What needs to happen">
                <Input autoFocus required value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
              </Labelled>
              <Labelled label="Due (optional)">
                <Input type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} />
              </Labelled>
              <Labelled label="Details (optional)">
                <Textarea value={detail} maxLength={4000} onChange={(event) => setDetail(event.target.value)} />
              </Labelled>
            </>
          )}
          {error ? (
            <p role="alert" className="text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={saving} disabled={draft.mode !== "complete" && !title.trim()}>
              {draft.mode === "create" ? "Add" : draft.mode === "edit" ? "Save" : "Complete"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Labelled({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-foreground">{label}</span>
      {children}
    </label>
  );
}
