"use client";

import * as React from "react";
import Link from "next/link";
import {
  CalendarDays,
  CheckSquare,
  FileText,
  Gavel,
  History,
  ListTodo,
  Mail,
  ScrollText,
  StickyNote,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { TimelineEvent } from "@/lib/server/people/timeline";
import type { TimelineEventType } from "@/lib/server/people/model";
import { formatDateTime, formatMonthGroup } from "./shared";

/**
 * Relationship timeline (Part 5) — every authorized touchpoint in one
 * chronological view: emails, meetings, calendar events, decisions, actions,
 * documents, notes and follow-ups. Filterable by type, paginated, grouped by
 * month, every entry links to its source.
 */

const TYPE_META: Record<string, { label: string; icon: React.ComponentType<{ className?: string }>; classes: string }> = {
  email: { label: "Email", icon: Mail, classes: "border-sky-200 bg-sky-50 text-sky-700" },
  meeting: { label: "Meeting", icon: VideoGlyph, classes: "border-brand-200 bg-brand-50 text-brand-700" },
  event: { label: "Calendar", icon: CalendarDays, classes: "border-violet-200 bg-violet-50 text-violet-700" },
  decision: { label: "Decision", icon: Gavel, classes: "border-emerald-200 bg-emerald-50 text-emerald-700" },
  action: { label: "Action", icon: CheckSquare, classes: "border-amber-200 bg-amber-50 text-amber-700" },
  document: { label: "Document", icon: FileText, classes: "border-slate-300 bg-slate-100 text-slate-700" },
  note: { label: "Note", icon: StickyNote, classes: "border-border bg-surface text-muted-foreground" },
  "follow-up": { label: "Follow-up", icon: ListTodo, classes: "border-rose-200 bg-rose-50 text-rose-700" },
};

function VideoGlyph({ className }: { className?: string }) {
  return <History className={className} aria-hidden="true" />;
}

export function ProfileTimelineTab({ contactId, contactName }: { contactId: string; contactName: string }) {
  const [events, setEvents] = React.useState<TimelineEvent[]>([]);
  const [typeCounts, setTypeCounts] = React.useState<{ type: TimelineEventType; count: number }[]>([]);
  const [selectedTypes, setSelectedTypes] = React.useState<Set<TimelineEventType>>(new Set());
  const [cursor, setCursor] = React.useState<string | null>(null);
  const [hasMore, setHasMore] = React.useState(false);
  const [initialLoaded, setInitialLoaded] = React.useState(false);
  const [loadingMore, setLoadingMore] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const requestId = React.useRef(0);

  const fetchPage = React.useCallback(
    (before: string | null, types: Set<TimelineEventType>) => {
      const id = ++requestId.current;
      const params = new URLSearchParams();
      if (types.size > 0) params.set("types", [...types].join(","));
      if (before) params.set("before", before);
      fetch(`/api/people/${contactId}/timeline?${params.toString()}`)
        .then((r) => r.json())
        .then((data) => {
          if (id !== requestId.current) return; // stale response
          if (!data.ok) {
            setError(data.message ?? "The timeline couldn't load.");
            return;
          }
          setError(null);
          setEvents((existing) => (before ? [...existing, ...(data.events as TimelineEvent[])] : (data.events as TimelineEvent[])));
          setCursor(data.nextCursor);
          setHasMore(data.hasMore);
          if (!before) setTypeCounts(data.availableTypes);
        })
        .catch(() => {
          if (id === requestId.current) setError("The timeline couldn't load. Please try again.");
        })
        .finally(() => {
          if (id === requestId.current) {
            setInitialLoaded(true);
            setLoadingMore(false);
          }
        });
    },
    [contactId],
  );

  React.useEffect(() => {
    fetchPage(null, selectedTypes);
  }, [fetchPage, selectedTypes]);

  function toggleType(type: TimelineEventType) {
    setSelectedTypes((current) => {
      const next = new Set(current);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }

  // Group events by month for elegant sectioning.
  const groups: { month: string; events: TimelineEvent[] }[] = [];
  for (const event of events) {
    const month = formatMonthGroup(event.at);
    const last = groups[groups.length - 1];
    if (last && last.month === month) last.events.push(event);
    else groups.push({ month, events: [event] });
  }

  return (
    <div>
      {/* Type filters */}
      <div className="flex flex-wrap items-center gap-1.5">
        {typeCounts.map(({ type, count }) => {
          const meta = TYPE_META[type]!;
          const active = selectedTypes.has(type);
          return (
            <button
              key={type}
              type="button"
              onClick={() => toggleType(type)}
              aria-pressed={active}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                active ? meta.classes : "border-border bg-surface text-muted-foreground hover:text-foreground",
              )}
            >
              <meta.icon className="size-3" aria-hidden="true" />
              {meta.label}
              <span className="tabular-nums opacity-70">{count}</span>
            </button>
          );
        })}
        {selectedTypes.size > 0 && (
          <Button variant="ghost" size="sm" className="text-xs" onClick={() => setSelectedTypes(new Set())}>
            Clear
          </Button>
        )}
      </div>

      <div className="mt-5">
        {!initialLoaded ? (
          <div className="space-y-3">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="flex gap-3">
                <Skeleton className="size-8 rounded-lg" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-1/3" />
                  <Skeleton className="h-3 w-2/3" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <EmptyState icon={ScrollText} title="Timeline unavailable" description={error} />
        ) : events.length === 0 ? (
          <EmptyState
            icon={ScrollText}
            title={selectedTypes.size > 0 ? "Nothing in this filter" : "No shared history yet"}
            description={
              selectedTypes.size > 0
                ? "Try clearing the filters to see the full relationship."
                : `Emails, meetings, decisions and notes involving ${contactName} will appear here as they happen.`
            }
          />
        ) : (
          <Card>
            <CardContent className="pt-5">
              {groups.map((group) => (
                <section key={group.month} className="mb-6 last:mb-0">
                  <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-subtle-foreground">
                    {group.month}
                  </h3>
                  <ol className="relative space-y-4 border-l border-border pl-5">
                    {group.events.map((event) => {
                      const meta = TYPE_META[event.type]!;
                      return (
                        <li key={event.key} className="relative">
                          <span
                            className={cn(
                              "absolute -left-[27px] flex size-5 items-center justify-center rounded-full border bg-background",
                              meta.classes,
                            )}
                          >
                            <meta.icon className="size-3" aria-hidden="true" />
                          </span>
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <p className="text-sm font-medium text-foreground">{event.title}</p>
                            <span className={cn("rounded-full border px-1.5 py-0 text-2xs font-medium", meta.classes)}>
                              {meta.label}
                            </span>
                            {event.status && event.status !== "confirmed" ? (
                              <span className="text-2xs text-subtle-foreground">· {event.status}</span>
                            ) : null}
                          </div>
                          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{event.description}</p>
                          <p className="mt-1 flex flex-wrap items-center gap-x-2 text-2xs text-subtle-foreground">
                            <span>{formatDateTime(event.at)}</span>
                            <span aria-hidden="true">·</span>
                            <span>via {event.sourceLabel}</span>
                            {event.organization ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>{event.organization}</span>
                              </>
                            ) : null}
                            {event.href ? (
                              <>
                                <span aria-hidden="true">·</span>
                                <Link href={event.href} className="font-medium text-brand-700 hover:underline">
                                  Open source →
                                </Link>
                              </>
                            ) : null}
                          </p>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              ))}
              {hasMore && cursor ? (
                <div className="mt-2 flex justify-center border-t border-border pt-4">
                  <Button variant="outline" size="sm" disabled={loadingMore} onClick={() => {
                    setLoadingMore(true);
                    fetchPage(cursor, selectedTypes);
                  }}>
                    {loadingMore ? "Loading…" : "Load earlier history"}
                  </Button>
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
