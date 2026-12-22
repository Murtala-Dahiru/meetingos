"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarPlus, Inbox, ListPlus, Plus, Video, Zap } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { createFollowUpAction } from "@/app/(app)/inbox/actions";
import { onAskMeetingOS } from "@/components/home/ai-command-bar";
import { cn } from "@/lib/utils";

/**
 * Quick actions — the handful of things people do most. Every button is
 * functional: navigation to the right module surface, or a canonical write
 * (creating a follow-up goes through the inbox server action, so the record
 * is identical to one created in the Inbox).
 */

export function QuickActions({ onFollowUpCreated }: { onFollowUpCreated?: () => void }) {
  const [followUpOpen, setFollowUpOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [dueAt, setDueAt] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [notice, setNotice] = React.useState<string | null>(null);

  const submitFollowUp = async () => {
    if (busy || !title.trim()) return;
    setBusy(true);
    setNotice(null);
    const result = await createFollowUpAction({
      title,
      dueAtIso: dueAt ? new Date(`${dueAt}:00`).toISOString() : null,
    });
    setBusy(false);
    if (result?.ok) {
      setFollowUpOpen(false);
      setTitle("");
      setDueAt("");
      setNotice("Follow-up created — it's in your priorities now.");
      onFollowUpCreated?.();
    } else {
      setNotice(result?.message ?? "Could not create the follow-up.");
    }
  };

  return (
    <Card>
      <CardHeader className="flex-row items-center justify-between space-y-0">
        <CardTitle>Quick actions</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2">
        <div className="grid grid-cols-2 gap-2">
          <Link
            href="/meetings"
            className={cn(buttonVariants({ variant: "outline" }), "h-auto flex-col gap-1.5 px-3 py-3")}
          >
            <Video className="size-4" aria-hidden="true" />
            <span className="text-[13px]">Start / join</span>
          </Link>
          <Link
            href="/calendar"
            className={cn(buttonVariants({ variant: "outline" }), "h-auto flex-col gap-1.5 px-3 py-3")}
          >
            <CalendarPlus className="size-4" aria-hidden="true" />
            <span className="text-[13px]">Schedule</span>
          </Link>
          <Link
            href="/inbox"
            className={cn(buttonVariants({ variant: "outline" }), "h-auto flex-col gap-1.5 px-3 py-3")}
          >
            <Inbox className="size-4" aria-hidden="true" />
            <span className="text-[13px]">Compose</span>
          </Link>
          <Button
            variant="outline"
            className="h-auto flex-col gap-1.5 px-3 py-3"
            onClick={() => setFollowUpOpen(true)}
          >
            <ListPlus className="size-4" aria-hidden="true" />
            <span className="text-[13px]">Follow-up</span>
          </Button>
        </div>
        <Button
          variant="primary"
          className="w-full justify-start gap-2"
          onClick={() => onAskMeetingOS("What should I focus on today?")}
        >
          <Zap className="size-4" aria-hidden="true" />
          Ask MeetingOS
          <kbd className="ml-auto rounded border border-white/30 bg-white/10 px-1.5 text-[10px] font-medium">/</kbd>
        </Button>
        {notice ? <p className="text-xs text-success-700">{notice}</p> : null}
      </CardContent>

      <Dialog open={followUpOpen} onOpenChange={setFollowUpOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>New follow-up</DialogTitle>
            <DialogDescription>
              A personal commitment — tracked with your inbox follow-ups and today&apos;s priorities.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input
              autoFocus
              placeholder="What do you need to do?"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void submitFollowUp();
              }}
            />
            <div>
              <label className="mb-1 block text-xs font-medium text-muted-foreground" htmlFor="followup-due">
                Due (optional)
              </label>
              <input
                id="followup-due"
                type="datetime-local"
                value={dueAt}
                onChange={(event) => setDueAt(event.target.value)}
                className="h-9 w-full rounded-lg border bg-background px-3 text-sm text-foreground"
              />
            </div>
            {notice && !busy ? <p className="text-xs text-warning-700">{notice}</p> : null}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setFollowUpOpen(false)}>
              Cancel
            </Button>
            <Button variant="primary" onClick={() => void submitFollowUp()} disabled={busy || !title.trim()}>
              <Plus className="size-3.5" aria-hidden="true" />
              {busy ? "Creating…" : "Create follow-up"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
