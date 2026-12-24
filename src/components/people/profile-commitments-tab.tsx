"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarPlus, Check, ListPlus, Mail, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { EmptyState } from "@/components/ui/empty-state";
import { useToast } from "@/components/ui/toast";
import type { CommitmentView, ContactCommitments } from "@/lib/server/people/commitments";
import { cn } from "@/lib/utils";
import { FollowUpRow } from "./follow-ups";
import { scheduleHref } from "./people-directory";
import { Loaded } from "./profile-sections";
import { contactOp, Day, linkClass, Section, useSection } from "./shared";

type Person = { id: string; name: string; emailAddress: string };

/** What each of you owes, only where the record names who. Changes go to that record. */
export function ProfileCommitmentsTab({ contact, onAdd, onChanged }: { contact: Person; onAdd: () => void; onChanged: () => void }) {
  const section = useSection<ContactCommitments>(`/api/people/${contact.id}/sections?section=commitments`);
  const [showDone, setShowDone] = React.useState(false);
  const first = contact.name.split(" ")[0]!;
  const changed = () => {
    section.reload();
    onChanged();
  };
  const list = (items: CommitmentView[]) => (
    <ul className="divide-y">{items.map((item) => (item.followUp ? <FollowUpRow key={item.key} item={item.followUp} showPerson={false} onChanged={changed} /> : <ActionRow key={item.key} item={item} contact={contact} onChanged={changed} />))}</ul>
  );
  return (
    <Loaded section={section}>
      {(data) => {
        const groups = [
          { title: "You owe", items: data.mine },
          { title: `${first} owes`, items: data.theirs },
          { title: "Waiting for a reply", items: data.waiting },
        ].filter((group) => group.items.length > 0);
        const nothing = groups.length === 0 && data.responsibilities.length === 0 && data.completed.length === 0;
        return nothing ? (
          <EmptyState title={`Nothing open with ${contact.name}`} description="Meeting actions with a named owner and follow-ups you add appear here." actions={<Button size="sm" variant="outline" onClick={onAdd}><ListPlus aria-hidden="true" /> Add follow-up</Button>} />
        ) : (
          <div className="space-y-9">
            {groups.map((group) => <Section key={group.title} title={group.title} action={<span className="text-caption tabular-nums text-muted-foreground">{group.items.length}</span>}>{list(group.items)}</Section>)}
            <Button size="sm" variant="outline" onClick={onAdd}><ListPlus aria-hidden="true" /> Add follow-up</Button>
            {data.responsibilities.length > 0 ? (
              <Section title="Responsible for decisions">
                <ul className="divide-y">
                  {data.responsibilities.map((item) => (
                    <li key={item.id} className="py-3">
                      <Link href={`/meetings/${item.meetingId}?tab=decisions`} className={cn("text-body", linkClass)}>{item.title}</Link>
                      <p className="mt-0.5 text-caption text-muted-foreground">{item.mine ? "You" : item.ownerName}, decided in {item.meetingTitle}</p>
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}
            {data.completed.length > 0 ? (
              showDone ? <Section title="Completed" action={<Button size="xs" variant="ghost" onClick={() => setShowDone(false)}>Hide</Button>}>{list(data.completed)}</Section> : <Button size="sm" variant="ghost" onClick={() => setShowDone(true)}>Show completed ({data.completed.length})</Button>
            ) : null}
          </div>
        );
      }}
    </Loaded>
  );
}

function ActionRow({ item, contact, onChanged }: { item: CommitmentView; contact: Person; onChanged: () => void }) {
  const router = useRouter();
  const { toast } = useToast();
  const [busy, setBusy] = React.useState(false);
  const done = item.completedAt !== null;

  async function mark(value: boolean) {
    setBusy(true);
    const result = await contactOp(contact.id, { op: "action-status", meetingId: item.meetingId, actionId: item.id, done: value });
    setBusy(false);
    toast(result.ok ? { title: value ? "Action completed" : "Action reopened", variant: "success", ...(value ? { action: { label: "Undo", onClick: () => void mark(false) } } : {}) } : { title: "That didn't work", description: result.message, variant: "danger" });
    if (result.ok) onChanged();
  }
  async function follow() {
    const result = await contactOp(contact.id, { op: "add-follow-up", title: `Check on: ${item.title}`.slice(0, 200), direction: "mine", dueAt: item.dueAt && new Date(item.dueAt) > new Date() ? item.dueAt : null });
    toast(result.ok ? { title: "Follow-up added", variant: "success" } : { title: "That didn't work", description: result.message, variant: "danger" });
    if (result.ok) onChanged();
  }

  return (
    <li aria-busy={busy} className={cn("flex items-start gap-3 py-3 transition-opacity", busy && "opacity-50")}>
      <button
        type="button"
        role="checkbox"
        aria-checked={done}
        aria-label={done ? `Reopen ${item.title}` : `Complete ${item.title}`}
        title={item.canUpdate ? undefined : "Only its owner or the meeting's hosts can change this"}
        disabled={busy || !item.canUpdate}
        onClick={() => void mark(!done)}
        className={cn(
          "relative mt-0.5 flex size-[18px] shrink-0 items-center justify-center rounded-full border transition-colors before:absolute before:-inset-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed",
          done ? "border-success-600 bg-success-600 text-white" : "border-border-strong enabled:hover:border-success-600 disabled:border-dashed",
        )}
      >
        {done ? <Check className="size-3" strokeWidth={3} aria-hidden="true" /> : null}
      </button>
      <div className="min-w-0 flex-1">
        <p className={cn("break-words text-body text-foreground", done && "text-muted-foreground line-through")}>{item.title}</p>
        {item.detail ? <p className="mt-0.5 line-clamp-2 text-[13px] leading-5 text-muted-foreground">{item.detail}</p> : null}
        <p className="mt-0.5 flex flex-wrap gap-x-2.5 text-caption text-muted-foreground">
          <span>{item.ownerName}</span>
          {done ? <span>Completed <Day iso={item.completedAt!} /></span> : item.dueAt ? <span className={cn(item.overdue && "font-medium text-danger-700")}>{item.overdue ? "Overdue, " : "Due "}<Day iso={item.dueAt} /></span> : <span>No due date</span>}
          {!done && item.status === "blocked" ? <span className="text-warning-700">Blocked</span> : null}
          {item.href ? <Link href={item.href} className={cn("max-w-72 truncate", linkClass)}>{item.source}</Link> : <span>{item.source}</span>}
        </p>
      </div>
      {done ? null : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" aria-label={`Actions for ${item.title}`}><MoreHorizontal aria-hidden="true" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-56">
            <DropdownMenuItem onSelect={() => void follow()}><ListPlus aria-hidden="true" /> Add a follow-up</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push(`/inbox?compose=1&to=${encodeURIComponent(contact.emailAddress)}&subject=${encodeURIComponent(item.title)}`)}><Mail aria-hidden="true" /> Write to {contact.name.split(" ")[0]}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => router.push(scheduleHref(contact))}><CalendarPlus aria-hidden="true" /> Schedule a meeting</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </li>
  );
}
