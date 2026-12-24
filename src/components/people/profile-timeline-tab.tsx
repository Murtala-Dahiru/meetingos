"use client";

import * as React from "react";
import Link from "next/link";
import { CheckSquare, FileText, Flag, Gavel, ListTodo, Mail, MessagesSquare, StickyNote, Video, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-time";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorState } from "@/components/ui/error-state";
import { fromLocalInput, minuteOfDay, showTime } from "@/lib/display-clock";
import type { TimelineEventType } from "@/lib/server/people/model";
import type { TimelineEvent, TimelinePage } from "@/lib/server/people/timeline";
import { cn } from "@/lib/utils";
import { Day, linkClass, ListSkeleton, send } from "./shared";

const TYPES: Record<TimelineEventType, { label: string; one: string; icon: LucideIcon }> = {
  email: { label: "Mail", one: "Mail", icon: Mail },
  chat: { label: "Chats and calls", one: "Chat", icon: MessagesSquare },
  meeting: { label: "Meetings", one: "Meeting", icon: Video },
  decision: { label: "Decisions", one: "Decision", icon: Gavel },
  action: { label: "Actions", one: "Action", icon: CheckSquare },
  document: { label: "Documents", one: "Document", icon: FileText },
  "follow-up": { label: "Follow-ups", one: "Follow-up", icon: ListTodo },
  note: { label: "Notes", one: "Note", icon: StickyNote },
  milestone: { label: "Milestones", one: "Milestone", icon: Flag },
};
const ORDER = Object.keys(TYPES) as TimelineEventType[];
const monthOf = (iso: string) => showTime(iso, { month: "long", year: "numeric" });

/** History with one person, newest first. Every entry opens the record it comes from. */
export function ProfileTimelineTab({ contactId, name }: { contactId: string; name: string }) {
  const [types, setTypes] = React.useState<TimelineEventType[]>([]);
  const [from, setFrom] = React.useState("");
  const [to, setTo] = React.useState("");
  const [round, setRound] = React.useState(0);
  const [page, setPage] = React.useState<{ key: string; events: TimelineEvent[]; next: string | null } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [more, setMore] = React.useState(false);

  const query = new URLSearchParams();
  if (types.length) query.set("types", types.join(","));
  const start = fromLocalInput(from && `${from}T00:00`);
  const end = fromLocalInput(to && `${to}T00:00`);
  if (start) query.set("from", start.toISOString());
  if (end) query.set("to", minuteOfDay(end, 1, 0).toISOString());
  const url = `/api/people/${contactId}/timeline?${query}`;
  const key = `${round} ${url}`;
  const current = React.useRef(key);

  React.useEffect(() => {
    current.current = key;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void send<TimelinePage>(url, { signal: controller.signal }).then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok) setPage({ key, events: result.events, next: result.nextCursor });
        setError(result.ok ? null : result.message);
      });
    });
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [url, key]);

  async function loadMore() {
    if (!page?.next) return;
    setMore(true);
    const result = await send<TimelinePage>(`${url}&cursor=${encodeURIComponent(page.next)}`);
    setMore(false);
    // Filters changed meanwhile: this page belongs to the old list.
    if (current.current !== key) return;
    if (!result.ok) return setError(result.message);
    setError(null);
    setPage({ key, events: [...page.events, ...result.events], next: result.nextCursor });
  }

  const loading = page?.key !== key && !error;
  const filtered = types.length > 0 || Boolean(from || to);
  const groups: { month: string; events: TimelineEvent[] }[] = [];
  for (const event of page?.events ?? []) {
    const month = monthOf(event.at);
    if (groups.at(-1)?.month === month) groups.at(-1)!.events.push(event);
    else groups.push({ month, events: [event] });
  }

  return (
    <div>
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1.5">
          {ORDER.map((type) => {
            const on = types.includes(type);
            return (
              <button
                key={type}
                type="button"
                aria-pressed={on}
                onClick={() => setTypes(on ? types.filter((item) => item !== type) : [...types, type])}
                className={cn(
                  "rounded-full border px-2.5 py-1 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60",
                  on ? "border-foreground bg-foreground text-background" : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
                )}
              >
                {TYPES[type].label}
              </button>
            );
          })}
        </div>
        <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
          <DateField aria-label="From" className="w-36" value={from} max={to || undefined} onChange={(event) => setFrom(event.target.value)} />
          to
          <DateField aria-label="To" className="w-36" value={to} min={from || undefined} onChange={(event) => setTo(event.target.value)} />
          {filtered ? <Button size="sm" variant="ghost" onClick={() => { setTypes([]); setFrom(""); setTo(""); }}>Clear</Button> : null}
        </div>
      </div>

      <div className={cn("mt-6 transition-opacity", loading && page && "opacity-60")} aria-busy={loading}>
        {error && !page ? (
          <ErrorState title="Couldn't load the history" description={error} onRetry={() => { setError(null); setRound(round + 1); }} />
        ) : !page ? (
          <ListSkeleton />
        ) : page.events.length === 0 ? (
          <EmptyState title={filtered ? "Nothing in this selection" : `No history with ${name} yet`} description={filtered ? "Choose other types or dates." : "Mail, meetings, decisions and follow-ups will appear here as they happen."} />
        ) : (
          <div className="space-y-8">
            {groups.map((group) => (
              <section key={group.month} aria-label={group.month}>
                <h3 className="border-b pb-2 text-[13px] font-semibold text-foreground">{group.month}</h3>
                <ol className="divide-y">{group.events.map((event) => <Entry key={event.key} event={event} />)}</ol>
              </section>
            ))}
          </div>
        )}
        {error && page ? <p role="alert" className="mt-4 text-center text-[13px] text-danger-700">{error}</p> : null}
        {page?.next ? <div className="mt-5 text-center"><Button size="sm" variant="outline" loading={more} disabled={loading} onClick={() => void loadMore()}>Show earlier</Button></div> : null}
      </div>
    </div>
  );
}

function Entry({ event }: { event: TimelineEvent }) {
  const { icon: Icon, one } = TYPES[event.type];
  return (
    <li className="relative flex gap-3 py-3 transition-colors has-[a]:hover:bg-surface sm:px-2">
      <Icon className="mt-1 size-4 shrink-0 text-subtle-foreground" aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="break-words text-body text-foreground">
          {event.href ? <Link href={event.href} className={cn(linkClass, "after:absolute after:inset-0")}>{event.title}</Link> : event.title}
        </p>
        {event.description ? <p className="mt-0.5 line-clamp-2 break-words text-[13px] leading-5 text-muted-foreground">{event.description}</p> : null}
        <p className="mt-0.5 flex flex-wrap gap-x-2.5 text-caption text-muted-foreground">
          <span>{one}{event.status ? `, ${event.status}` : ""}</span>
          {event.source && event.source !== event.title ? <span className="max-w-72 truncate">{event.source}</span> : null}
          {event.organization ? <span className="max-w-60 truncate">At {event.organization}</span> : null}
        </p>
      </div>
      <Day iso={event.at} time className="shrink-0 pt-0.5 text-caption tabular-nums text-muted-foreground" />
    </li>
  );
}
