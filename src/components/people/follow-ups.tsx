"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlarmClock, Bell, Check, MoreHorizontal, Pencil, X } from "lucide-react";
import { timePresets } from "@/components/inbox/shared";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { SegmentedControl } from "@/components/ui/segmented";
import { useToast } from "@/components/ui/toast";
import { fromLocalInput, toLocalInput } from "@/lib/display-clock";
import type { FollowUpView } from "@/lib/server/people/followups";
import type { FollowUpDirection } from "@/lib/server/people/model";
import { cn } from "@/lib/utils";
import { FormDialog } from "./form-dialog";
import { contactOp, Day, linkClass, send } from "./shared";

/** Follow-ups are one record: a change here shows in Inbox and Home too. */

const DIRECTIONS: { value: FollowUpDirection; label: string }[] = [
  { value: "mine", label: "I'll do it" },
  { value: "theirs", label: "They'll do it" },
  { value: "waiting", label: "Waiting for a reply" },
];

export function FollowUpDialog({ contact, item, onClose, onSaved }: { contact: { id: string; name: string }; item?: FollowUpView; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = React.useState(item?.title ?? "");
  const [detail, setDetail] = React.useState(item?.detail ?? "");
  const [due, setDue] = React.useState(item?.dueAt ? toLocalInput(new Date(item.dueAt)) : "");
  const [reminder, setReminder] = React.useState(item?.reminderAt ? toLocalInput(new Date(item.reminderAt)) : "");
  const [direction, setDirection] = React.useState<FollowUpDirection>(item?.direction ?? "mine");
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    const body = { title, detail, direction, dueAt: fromLocalInput(due)?.toISOString() ?? null, reminderAt: fromLocalInput(reminder)?.toISOString() ?? null };
    const result = item ? await send(`/api/people/follow-ups/${item.id}`, { method: "PATCH", body }) : await contactOp(contact.id, { op: "add-follow-up", ...body });
    setSaving(false);
    if (!result.ok) return setError(result.message);
    onClose();
    onSaved();
  }

  return (
    <FormDialog title={item ? "Edit follow-up" : `Follow up with ${contact.name}`} values={[title, detail, due, reminder, direction]} className="max-w-md" onClose={onClose}>
        <form onSubmit={submit} className="space-y-4">
          <Field label="What needs to happen" htmlFor="follow-title"><Input id="follow-title" autoFocus required maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} /></Field>
          <SegmentedControl size="sm" aria-label="Who it waits on" options={DIRECTIONS} value={direction} onValueChange={setDirection} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Due" htmlFor="follow-due" optional><Input id="follow-due" type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} /></Field>
            <Field label="Remind me" htmlFor="follow-reminder" optional><Input id="follow-reminder" type="datetime-local" value={reminder} onChange={(event) => setReminder(event.target.value)} /></Field>
          </div>
          <p className="text-caption text-muted-foreground">Without a reminder time you are notified when it is due. Nobody else is contacted.</p>
          <Field label="Details" htmlFor="follow-detail" optional><Textarea id="follow-detail" rows={3} maxLength={2000} value={detail} onChange={(event) => setDetail(event.target.value)} /></Field>
          {error ? <p role="alert" className="text-[13px] text-danger-700">{error}</p> : null}
          <DialogFooter>
            <Button variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loading={saving} disabled={!title.trim()}>{item ? "Save" : "Add follow-up"}</Button>
          </DialogFooter>
        </form>
    </FormDialog>
  );
}

const WAITS: Record<FollowUpDirection, string | null> = { mine: null, theirs: "They'll do it", waiting: "Waiting for a reply" };

export function FollowUpRow({ item, showPerson = true, onChanged }: { item: FollowUpView; showPerson?: boolean; onChanged?: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const done = item.status === "done";
  const changed = () => (onChanged ? onChanged() : router.refresh());

  async function patch(body: Record<string, unknown>, title: string, undo?: Record<string, unknown>) {
    setBusy(true);
    const result = await send(`/api/people/follow-ups/${item.id}`, { method: "PATCH", body });
    setBusy(false);
    if (!result.ok) return toast({ title: "That didn't work", description: result.message, variant: "danger" });
    toast({ title, variant: "success", ...(undo ? { action: { label: "Undo", onClick: () => void patch(undo, "Undone") } } : {}) });
    changed();
  }

  return (
    <li className={cn("flex items-start gap-3 py-3 transition-opacity", busy && "opacity-50")} aria-busy={busy}>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Reopen ${item.title}` : `Complete ${item.title}`}
        disabled={busy}
        onClick={() => void (done ? patch({ status: "open" }, "Follow-up reopened") : patch({ status: "done" }, "Follow-up completed", { status: "open" }))}
        className={cn(
          "relative mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border transition-colors before:absolute before:-inset-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          done ? "border-success-600 bg-success-600 text-white" : "border-border-strong hover:border-success-600",
        )}
      >
        {done ? <Check className="size-3" strokeWidth={3} aria-hidden="true" /> : null}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("break-words text-body text-foreground", done && "text-muted-foreground line-through")}>{item.title}</p>
        {item.detail ? <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{item.detail}</p> : null}
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-caption text-muted-foreground">
          {showPerson && item.contact ? <Link href={`/people/${item.contact.id}`} className={cn("max-w-60 truncate", linkClass)}>{item.contact.name}</Link> : null}
          {done ? item.completedAt ? <span>Completed <Day iso={item.completedAt} /></span> : null : item.dueAt ? <span className={cn(item.overdue && "font-medium text-danger-700")}>{item.overdue ? "Overdue, " : "Due "}<Day iso={item.dueAt} time /></span> : <span>No due date</span>}
          {!done && WAITS[item.direction] ? <span>{WAITS[item.direction]}</span> : null}
          {!done && item.status === "snoozed" && item.snoozedUntil ? <span>Snoozed until <Day iso={item.snoozedUntil} time /></span> : null}
          {!done && item.reminderAt && new Date(item.reminderAt).getTime() !== (item.dueAt ? new Date(item.dueAt).getTime() : 0) ? <span className="inline-flex items-center gap-1"><Bell className="size-3" aria-hidden="true" /><Day iso={item.reminderAt} time /></span> : null}
          {item.conversationId ? <Link href={`/inbox?c=${item.conversationId}`} className={linkClass}>Conversation</Link> : null}
        </p>
      </div>
      {done ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="icon-xs" variant="ghost" aria-label={`Actions for ${item.title}`}><MoreHorizontal aria-hidden="true" /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            {item.contact ? <DropdownMenuItem onSelect={() => setEditing(true)}><Pencil aria-hidden="true" /> Edit</DropdownMenuItem> : null}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Snooze until</DropdownMenuLabel>
            {timePresets().slice(0, 4).map((preset) => (
              <DropdownMenuItem key={preset.label} onSelect={() => void patch({ status: "snoozed", snoozedUntil: preset.at.toISOString() }, `Snoozed until ${preset.label.toLowerCase()}`, { status: "open", snoozedUntil: null })}>
                <AlarmClock aria-hidden="true" /> {preset.label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => void patch({ status: "dismissed" }, "Follow-up dismissed", { status: "open" })}><X aria-hidden="true" /> Dismiss</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {editing && item.contact ? <FollowUpDialog contact={item.contact} item={item} onClose={() => setEditing(false)} onSaved={changed} /> : null}
    </li>
  );
}
