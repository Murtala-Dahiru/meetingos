"use client";

import * as React from "react";
import Link from "next/link";
import { CalendarPlus, ListPlus, Quote } from "lucide-react";
import { FollowUpDialog, type FollowUpDraft } from "@/components/inbox/follow-up-dialog";
import { FollowUpItem } from "@/components/inbox/follow-up-item";
import { ScheduleMeetingDialog } from "@/components/inbox/schedule-meeting-dialog";
import { RelativeTime } from "@/components/inbox/shared";
import { PersonTrigger } from "@/components/people/person-popover";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { LocalTime } from "@/components/ui/local-time";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";
import type { AiSummaryKind, ConversationDetail } from "@/lib/inbox/model";

/**
 * Insights for the open conversation. A summary is requested only when the
 * user picks one; results already stored for this version open without a new
 * AI request. Every extracted item shows the sentence it comes from.
 * Mount with `key={conversation.id}` so nothing carries over between threads.
 */

const KINDS: { id: AiSummaryKind; label: string; none: string }[] = [
  { id: "short", label: "Short", none: "" },
  { id: "detailed", label: "Detailed", none: "" },
  { id: "key-points", label: "Key points", none: "No key points found." },
  { id: "requests", label: "Requests", none: "No requests found." },
  { id: "questions", label: "Questions", none: "No open questions found." },
  { id: "deadlines", label: "Deadlines", none: "No deadlines mentioned." },
  { id: "next-steps", label: "Next steps", none: "No next steps mentioned." },
];

interface Summary {
  text: string | null;
  items: { text: string; quote: string | null; messageId: string | null }[];
  engine: "llm" | "extractive";
  fallback: "not-configured" | "failed" | "budget" | null;
  coverage: { included: number; total: number };
}

type SummaryState = { status: "loading" } | { status: "error"; message: string } | { status: "ready"; summary: Summary };

const FALLBACK = {
  "not-configured": "AI isn't set up, so these are sentences picked from the messages.",
  failed: "AI didn't answer, so these are sentences picked from the messages.",
  budget: "Today's AI allowance is used up, so these are sentences picked from the messages.",
};

export function IntelligencePanel({
  conversation,
  onOpenConversation,
  onShowMessage,
  className,
}: {
  conversation: ConversationDetail;
  onOpenConversation: (id: string) => void;
  onShowMessage: (messageId: string) => void;
  className?: string;
}) {
  const [kind, setKind] = React.useState<AiSummaryKind | null>(null);
  const [results, setResults] = React.useState<Partial<Record<AiSummaryKind, SummaryState>>>({});
  const [followUp, setFollowUp] = React.useState<FollowUpDraft | null>(null);
  const [scheduling, setScheduling] = React.useState(false);
  const request = React.useRef<AbortController | null>(null);
  const openFollowUps = conversation.followUps.filter((item) => item.status !== "done");

  React.useEffect(() => () => request.current?.abort(), []);

  async function load(next: AiSummaryKind) {
    setKind(next);
    const known = results[next];
    if (known && known.status !== "error") return;
    const controller = new AbortController();
    request.current = controller;
    const store = (state: SummaryState) => setResults((current) => ({ ...current, [next]: state }));
    store({ status: "loading" });
    try {
      const response = await fetch("/api/inbox/ai/summary", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId: conversation.id, kind: next }),
        signal: controller.signal,
      });
      const body = (await response.json().catch(() => null)) as (Summary & { ok: boolean; message?: string }) | null;
      if (body?.ok) store({ status: "ready", summary: body });
      else store({ status: "error", message: body?.message ?? "The summary couldn't be created." });
    } catch {
      if (!controller.signal.aborted) store({ status: "error", message: "The summary couldn't be loaded. Check your connection." });
    }
  }

  return (
    <div className={cn("min-h-0 overflow-y-auto", className)}>
      <Section title="Summary">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kind of summary">
          {KINDS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-pressed={kind === id}
              onClick={() => void load(id)}
              className={cn(
                "h-7 rounded-md border px-2.5 text-caption font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60 max-md:h-10",
                kind === id
                  ? "border-brand-200 bg-brand-50 text-brand-700"
                  : "border-border text-muted-foreground hover:border-border-strong hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div aria-live="polite">
          {kind ? (
            <SummaryResult
              kind={kind}
              state={results[kind]}
              onRetry={() => void load(kind)}
              onShowMessage={onShowMessage}
              onAddFollowUp={(title, detail) => setFollowUp({ mode: "create", title, detail, conversationId: conversation.id })}
            />
          ) : null}
        </div>
      </Section>

      <Section
        title="Follow-ups"
        action={
          <Button variant="ghost" size="icon-xs" className="max-md:size-10" aria-label="Add a follow-up" title="Add a follow-up" onClick={() => setFollowUp({ mode: "create", conversationId: conversation.id })}>
            <ListPlus aria-hidden="true" />
          </Button>
        }
      >
        {openFollowUps.length > 0 ? (
          <ul className="-my-3 divide-y divide-border">
            {openFollowUps.map((item) => (
              <FollowUpItem key={item.id} item={item} onDialog={setFollowUp} />
            ))}
          </ul>
        ) : (
          <Quiet>None for this conversation.</Quiet>
        )}
      </Section>

      <Section
        title="Meetings"
        action={
          <Button variant="ghost" size="icon-xs" className="max-md:size-10" aria-label="Schedule a meeting" title="Schedule a meeting" onClick={() => setScheduling(true)}>
            <CalendarPlus aria-hidden="true" />
          </Button>
        }
      >
        {conversation.linkedMeetings.length > 0 ? (
          <ul className="space-y-2">
            {conversation.linkedMeetings.map((meeting) => (
              <li key={meeting.id}>
                <Link href={`/calendar?event=${meeting.id}`} className="block rounded text-[13px] font-medium text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">
                  {meeting.title}
                </Link>
                <p className="text-caption text-subtle-foreground">
                  <LocalTime iso={meeting.startUtc} options={{ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }} />
                  {meeting.status === "tentative" ? ", tentative" : meeting.status === "cancelled" ? ", cancelled" : ""}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <Quiet>No meetings linked.</Quiet>
        )}
      </Section>

      {conversation.relatedContacts.length > 0 ? (
        <Section title="People">
          <ul className="space-y-2.5">
            {conversation.relatedContacts.map((contact) => (
              <li key={contact.id} className="flex items-center gap-2.5">
                <PersonTrigger person={contact.id} name={contact.name} tabIndex={-1} className="shrink-0 rounded-full"><Avatar name={contact.name} size="sm" aria-hidden="true" /></PersonTrigger>
                <div className="min-w-0">
                  <PersonTrigger person={contact.id} name={contact.name} className="block max-w-full truncate text-[13px] font-medium text-foreground hover:underline">{contact.name}</PersonTrigger>
                  <p className="truncate text-caption text-subtle-foreground">
                    {[contact.title, contact.organization].filter(Boolean).join(", ") || contact.email}
                  </p>
                </div>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {conversation.relatedConversations.length > 0 ? (
        <Section title="Earlier with the same person">
          <ul className="-mx-2">
            {conversation.relatedConversations.map((related) => (
              <li key={related.id}>
                <button
                  type="button"
                  onClick={() => onOpenConversation(related.id)}
                  className="flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left transition-colors hover:bg-surface-strong/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                >
                  <span className="min-w-0 flex-1 truncate text-[13px] text-foreground">{related.subject || "(no subject)"}</span>
                  <RelativeTime iso={related.lastMessageAt} className="shrink-0 text-caption text-subtle-foreground" />
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {followUp ? <FollowUpDialog draft={followUp} onClose={() => setFollowUp(null)} /> : null}
      {scheduling ? <ScheduleMeetingDialog conversation={conversation} onClose={() => setScheduling(false)} /> : null}
    </div>
  );
}

function SummaryResult({
  kind,
  state,
  onRetry,
  onShowMessage,
  onAddFollowUp,
}: {
  kind: AiSummaryKind;
  state: SummaryState | undefined;
  onRetry: () => void;
  onShowMessage: (messageId: string) => void;
  onAddFollowUp: (title: string, detail: string) => void;
}) {
  if (!state || state.status === "loading") {
    return (
      <div className="mt-3 space-y-2">
        <span className="sr-only">Working on it</span>
        <Skeleton className="h-3.5 w-full" />
        <Skeleton className="h-3.5 w-11/12" />
        <Skeleton className="h-3.5 w-2/3" />
      </div>
    );
  }
  if (state.status === "error") {
    return (
      <div className="mt-3 text-[13px] text-danger-700">
        <p>{state.message}</p>
        <Button variant="outline" size="xs" className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      </div>
    );
  }
  const { text, items, engine, fallback, coverage } = state.summary;
  const actionable = kind === "requests" || kind === "deadlines" || kind === "next-steps" || kind === "questions";
  return (
    <div className="mt-3">
      {text ? <p className="whitespace-pre-wrap text-[13px] leading-[1.6] text-foreground">{text}</p> : null}
      {!text && items.length === 0 ? <Quiet>{KINDS.find((entry) => entry.id === kind)?.none || "Nothing to summarize."}</Quiet> : null}
      {items.length > 0 ? (
        <ul className={cn("space-y-3", text && "mt-3")}>
          {items.map((item, index) => (
            <li key={index} className="text-[13px] leading-5">
              <p className="text-foreground">{item.text}</p>
              {item.quote && item.quote !== item.text ? <p className="mt-0.5 line-clamp-3 text-muted-foreground">“{item.quote}”</p> : null}
              <span className="mt-1 flex gap-1">
                {item.messageId ? (
                  <Button variant="ghost" size="xs" className="-ml-2 h-6 px-2" onClick={() => onShowMessage(item.messageId!)}>
                    <Quote aria-hidden="true" />
                    Show message
                  </Button>
                ) : null}
                {actionable ? (
                  <Button variant="ghost" size="xs" className="h-6 px-2" onClick={() => onAddFollowUp(item.text.slice(0, 200), item.quote ?? "")}>
                    <ListPlus aria-hidden="true" />
                    Follow up
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="mt-3 text-caption text-subtle-foreground">
        {engine === "extractive" ? (fallback ? FALLBACK[fallback] : "Sentences picked from the messages.") : "Written by AI. Check important details."}
        {coverage.included < coverage.total ? ` Covers the latest ${coverage.included} of ${coverage.total} messages.` : ""}
      </p>
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="border-b border-border px-4 py-4 last:border-b-0">
      <div className="mb-2 flex h-6 items-center justify-between">
        <h2 className="text-[13px] font-semibold text-foreground">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] text-subtle-foreground">{children}</p>;
}
