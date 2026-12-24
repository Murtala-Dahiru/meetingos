"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, ListPlus, LogIn, MessageSquarePlus, UserRoundSearch, Video } from "lucide-react";
import { createFollowUpAction } from "@/app/(app)/inbox/actions";
import { useHome } from "@/components/home/use-home";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import type { Commitment } from "@/lib/home/model";
import type { HubData } from "@/lib/meetings/hub";
import { pastedJoinPath } from "@/lib/meetings/join";
import { cn } from "@/lib/utils";

/**
 * The six things people start from Home. Each one uses the creation flow of
 * the module it belongs to, so the result is the same as one made there. The
 * dialogs load when they are first opened.
 */

const ScheduleMeetingDialog = dynamic(() => import("@/components/meetings/schedule-meeting-dialog").then((module) => module.ScheduleMeetingDialog));
const NewMessageDialog = dynamic(() => import("@/components/communicate/create-dialogs").then((module) => module.NewMessageDialog));

export type HomeDialog = "join" | "schedule" | "message" | "commitment" | null;

export function QuickActions({ onOpen }: { onOpen: (dialog: HomeDialog) => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [starting, setStarting] = React.useState(false);

  const start = async () => {
    setStarting(true);
    const answer = (await fetch("/api/meetings", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
      .then((response) => response.json())
      .catch(() => null)) as { ok: boolean; meeting?: { joinPath: string }; message?: string } | null;
    if (answer?.ok && answer.meeting) return router.push(answer.meeting.joinPath);
    setStarting(false);
    toast({ title: "The meeting couldn’t be started", description: answer?.message ?? "Check your connection and try again.", variant: "danger" });
  };

  const others = [
    { label: "Join", hint: "Join a meeting with a link", icon: LogIn, dialog: "join" },
    { label: "Schedule", hint: "Schedule a meeting", icon: CalendarPlus, dialog: "schedule" },
    { label: "Message", hint: "Message someone", icon: MessageSquarePlus, dialog: "message" },
    { label: "Commitment", hint: "Add a commitment", icon: ListPlus, dialog: "commitment" },
  ] as const;
  // On a phone six equal targets, otherwise one row.
  const tile = "max-sm:h-16 max-sm:flex-col max-sm:gap-1 max-sm:rounded-xl max-sm:px-1 max-sm:text-caption sm:max-lg:px-2.5";
  return (
    <nav aria-label="Quick actions" className="grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
      <Button variant="primary" loading={starting} onClick={() => void start()} className={tile}>
        {starting ? null : <Video aria-hidden="true" />} {starting ? "Starting" : "Start meeting"}
      </Button>
      {others.map(({ label, hint, icon: Icon, dialog }) => (
        <Button key={dialog} variant="outline" className={tile} aria-label={`${label}: ${hint}`} title={hint} onClick={() => onOpen(dialog)}>
          <Icon aria-hidden="true" /> {label}
        </Button>
      ))}
      <Link href="/people?tab=directory" aria-label="People: Find a person" className={cn(buttonVariants({ variant: "outline" }), tile)}>
        <UserRoundSearch aria-hidden="true" /> <span className="lg:hidden">People</span>
        <span className="max-lg:hidden">Find a person</span>
      </Link>
    </nav>
  );
}

export function HomeDialogs({ open, onClose, templates }: { open: HomeDialog; onClose: () => void; templates: HubData["templates"] }) {
  const { refresh } = useHome();
  const { toast } = useToast();
  if (open === "join") return <JoinDialog onClose={onClose} />;
  if (open === "message") return <NewMessageDialog onClose={onClose} />;
  if (open === "commitment") return <CommitmentDialog onClose={onClose} />;
  if (open === "schedule") {
    return (
      <ScheduleMeetingDialog
        templates={templates}
        onClose={onClose}
        onScheduled={(title, warnings) => {
          onClose();
          toast({ title: `${title} is scheduled`, ...(warnings.length > 0 ? { description: warnings.join(" ") } : {}), variant: "success" });
          void refresh(["day", "focus", "insights"]);
        }}
      />
    );
  }
  return null;
}

function JoinDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [text, setText] = React.useState("");
  // A whole link, or just the code at its end.
  const path = pastedJoinPath(text);
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Join a meeting</DialogTitle>
          <DialogDescription>Paste the link you were given.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (path) router.push(path);
          }}
        >
          <Input value={text} onChange={(event) => setText(event.target.value)} aria-label="Meeting link" autoFocus />
          <Button type="submit" disabled={!path} className="w-full">
            Continue
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const dateField =
  "h-9 w-full rounded-lg border border-border-strong bg-background px-3 text-sm text-foreground focus-visible:border-brand-500 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-brand-500/20 max-sm:h-11";

/** Times are read in the zone Home shows them in, which can differ from the browser's. */
function DueField({ value, onChange, optional = false }: { value: string; onChange: (value: string) => void; optional?: boolean }) {
  const { clock } = useHome();
  const monday = (8 - clock.weekday) % 7 || 7;
  const presets = [
    { label: "Tomorrow", days: 1 },
    ...(monday > 1 ? [{ label: "Monday", days: monday }] : []),
    { label: "In a week", days: 7 },
  ];
  return (
    <div>
      <label className="mb-1 block text-caption font-medium text-muted-foreground" htmlFor="home-due">
        Due{optional ? " (optional)" : ""}
      </label>
      <input id="home-due" type="datetime-local" value={value} onChange={(event) => onChange(event.target.value)} className={dateField} />
      <div className="mt-2 flex flex-wrap gap-1.5">
        {presets.map((preset) => (
          <Button key={preset.label} type="button" variant="secondary" size="xs" className="max-sm:h-11" onClick={() => onChange(clock.toInput(clock.morning(preset.days)))}>
            {preset.label}
          </Button>
        ))}
      </div>
    </div>
  );
}

/** Uses the inbox's own follow-up, so the record is the same as one made there. */
function CommitmentDialog({ onClose }: { onClose: () => void }) {
  const { clock, refresh } = useHome();
  const { toast } = useToast();
  const [title, setTitle] = React.useState("");
  const [due, setDue] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || !title.trim()) return;
    setBusy(true);
    setError(null);
    const result = await createFollowUpAction({ title: title.trim(), dueAtIso: due ? clock.fromInput(due) : null }).catch(() => null);
    setBusy(false);
    if (!result?.ok) return setError(result?.message ?? "It couldn’t be saved. Check your connection and try again.");
    toast({ title: "Added to your commitments", description: title.trim(), variant: "success" });
    onClose();
    void refresh(["focus"]);
  };
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form onSubmit={(event) => void submit(event)} className="space-y-4">
          <DialogHeader>
            <DialogTitle>New commitment</DialogTitle>
            <DialogDescription>Only you see it. It is also in the follow-ups of your inbox.</DialogDescription>
          </DialogHeader>
          <Input autoFocus aria-label="What do you need to do?" placeholder="What do you need to do?" maxLength={500} value={title} onChange={(event) => setTitle(event.target.value)} />
          <DueField value={due} onChange={setDue} optional />
          {error ? (
            <p role="alert" className="text-[13px] text-danger-700">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={!title.trim()}>
              Add commitment
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RescheduleDialog({ item, onClose, onSave }: { item: Commitment; onClose: () => void; onSave: (dueAt: string) => Promise<boolean> }) {
  const { clock } = useHome();
  const [due, setDue] = React.useState(() => (item.dueAt ? clock.toInput(item.dueAt) : ""));
  const [busy, setBusy] = React.useState(false);
  const value = due ? clock.fromInput(due) : null;
  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <form
          className="space-y-4"
          onSubmit={async (event) => {
            event.preventDefault();
            if (!value) return;
            setBusy(true);
            const saved = await onSave(value);
            setBusy(false);
            if (saved) onClose();
          }}
        >
          <DialogHeader>
            <DialogTitle>Change the date</DialogTitle>
            <DialogDescription>{item.title}</DialogDescription>
          </DialogHeader>
          <DueField value={due} onChange={setDue} />
          <DialogFooter>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" loading={busy} disabled={!value}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
