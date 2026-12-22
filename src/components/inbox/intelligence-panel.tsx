"use client";

import * as React from "react";
import {
  CalendarPlus,
  CheckCheck,
  ChevronRight,
  Clock,
  Inbox,
  ListChecks,
  Sparkles,
  Users,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/components/ui/toast";
import { cn, getInitials } from "@/lib/utils";
import type { AiSummaryKind, ConversationDetail } from "@/lib/inbox/model";
import {
  confirmFollowUpAction,
  createFollowUpAction,
  updateFollowUpAction,
} from "@/app/(app)/inbox/actions";

/**
 * Area E — the contextual intelligence panel. Collapsible by design (the
 * reader always has room to breathe): grounded summaries on demand, detected
 * requests/deadlines with confirmable next steps, related contacts and
 * authorized history, and drafting actions. Everything is cached against the
 * conversation version and labeled with the engine that produced it.
 */

type PanelTab = "summary" | "insights" | "related";

const SUMMARY_KINDS: { id: AiSummaryKind; label: string }[] = [
  { id: "short", label: "Short" },
  { id: "detailed", label: "Detailed" },
  { id: "key-points", label: "Key points" },
];

interface SummaryState {
  loading: boolean;
  content: string | null;
  engine: "llm" | "extractive" | null;
  cached: boolean;
  error: string | null;
}

export function IntelligencePanel({
  conversation,
  className,
}: {
  conversation: ConversationDetail | null;
  className?: string;
}) {
  const [tab, setTab] = React.useState<PanelTab>("summary");
  const [kind, setKind] = React.useState<AiSummaryKind>("short");
  const [summary, setSummary] = React.useState<SummaryState>({ loading: false, content: null, engine: null, cached: false, error: null });
  const [meetOpen, setMeetOpen] = React.useState(false);
  const { toast } = useToast();

  // Fetch the selected summary kind; abort when the conversation or kind changes.
  React.useEffect(() => {
    if (!conversation || tab !== "summary") return;
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate loading reset before each fetch
    setSummary({ loading: true, content: null, engine: null, cached: false, error: null });
    fetch("/api/inbox/ai/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: conversation.id, kind }),
      signal: controller.signal,
    })
      .then(async (response) => response.json().catch(() => null))
      .then((payload: { ok?: boolean; content?: string; engine?: "llm" | "extractive"; cached?: boolean; message?: string } | null) => {
        if (!payload?.ok) {
          setSummary({ loading: false, content: null, engine: null, cached: false, error: payload?.message ?? "The summary couldn't be generated." });
          return;
        }
        setSummary({ loading: false, content: payload.content ?? "", engine: payload.engine ?? null, cached: Boolean(payload.cached), error: null });
      })
      .catch((error: unknown) => {
        if ((error as Error)?.name === "AbortError") return;
        setSummary({ loading: false, content: null, engine: null, cached: false, error: "Network problem — try again." });
      });
    return () => controller.abort();
  }, [conversation?.id, conversation?.sourceVersion, kind, tab, conversation]);

  if (!conversation) {
    return (
      <aside aria-label="Conversation intelligence" className={cn("flex flex-col items-center justify-center gap-3 px-6 text-center", className)}>
        <span className="flex size-10 items-center justify-center rounded-xl border border-border bg-surface text-brand-600">
          <Sparkles className="size-5" aria-hidden="true" />
        </span>
        <div>
          <p className="text-sm font-medium text-foreground">Intelligence appears with a conversation</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Summaries, detected requests and deadlines, related people, and drafting help — grounded in
            the thread you open.
          </p>
        </div>
      </aside>
    );
  }

  const lastIncoming = [...conversation.messages].reverse().find((message) => !message.isFromOwner);

  return (
    <aside aria-label="Conversation intelligence" className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-4">
        <Sparkles className="size-4 text-brand-600" aria-hidden="true" />
        <h2 className="text-sm font-semibold text-foreground">Intelligence</h2>
        <span className="ml-auto flex gap-0.5" role="tablist" aria-label="Intelligence sections">
          {(["summary", "insights", "related"] as PanelTab[]).map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "rounded-md px-2 py-1 text-2xs font-medium capitalize transition-colors",
                tab === id ? "bg-brand-50 text-brand-700" : "text-muted-foreground hover:bg-surface hover:text-foreground",
              )}
            >
              {id}
            </button>
          ))}
        </span>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {tab === "summary" ? (
          <section aria-label="Conversation summary">
            <div className="flex gap-1" role="group" aria-label="Summary detail">
              {SUMMARY_KINDS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={kind === option.id}
                  onClick={() => setKind(option.id)}
                  className={cn(
                    "rounded-full border px-2.5 py-1 text-2xs font-medium transition-colors",
                    kind === option.id
                      ? "border-brand-300 bg-brand-50 text-brand-700"
                      : "border-border text-muted-foreground hover:bg-surface",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <div className="mt-3">
              {summary.loading ? (
                <div className="space-y-2">
                  <Skeleton className="h-3 w-full" />
                  <Skeleton className="h-3 w-11/12" />
                  <Skeleton className="h-3 w-4/5" />
                </div>
              ) : summary.error ? (
                <p className="rounded-lg border border-danger-200 bg-danger-50 p-3 text-xs leading-relaxed text-danger-700">
                  {summary.error}
                </p>
              ) : (
                <p className="whitespace-pre-wrap text-[13px] leading-relaxed text-foreground">{summary.content}</p>
              )}
            </div>

            {summary.content ? (
              <p className="mt-3 flex items-center gap-1.5 text-2xs text-subtle-foreground">
                <Sparkles className="size-3" aria-hidden="true" />
                {summary.engine === "llm" ? "AI-generated" : "Extractive (deterministic)"} from this thread
                {summary.cached ? " · cached" : ""}
                {conversation.lastSyncAt ? ` · synced ${new Date(conversation.lastSyncAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}` : ""}
              </p>
            ) : null}
          </section>
        ) : null}

        {tab === "insights" ? (
          <InsightsTab conversation={conversation} onToast={toast} />
        ) : null}

        {tab === "related" ? (
          <RelatedTab conversation={conversation} />
        ) : null}
      </div>

      {/* Drafting actions */}
      <div className="shrink-0 space-y-2 border-t border-border px-4 py-3">
        {lastIncoming ? (
          <p className="truncate text-2xs text-subtle-foreground">
            Drafting context: last message from {lastIncoming.from.name}
          </p>
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={async () => {
              const result = await createFollowUpAction({
                title: `Reply to ${conversation.subject}`,
                conversationId: conversation.id,
              });
              toast({ title: result.ok ? "Follow-up created" : "Couldn't create", description: result.message, variant: result.ok ? "success" : "danger" });
            }}
          >
            <ListChecks aria-hidden="true" />
            Remind me
          </Button>
          <Button variant="outline" size="sm" onClick={() => setMeetOpen(true)}>
            <CalendarPlus aria-hidden="true" />
            Schedule a meeting
          </Button>
        </div>
      </div>

      {meetOpen ? (
        <MeetingSuggestionDialog conversation={conversation} onClose={() => setMeetOpen(false)} />
      ) : null}
    </aside>
  );
}

/* ─── Insights: requests, deadlines, follow-ups ───────────────────────────── */

function InsightsTab({
  conversation,
  onToast,
}: {
  conversation: ConversationDetail;
  onToast: ReturnType<typeof useToast>["toast"];
}) {
  const [kind, setKind] = React.useState<AiSummaryKind>("requests");
  const [state, setState] = React.useState<SummaryState>({ loading: true, content: null, engine: null, cached: false, error: null });

  React.useEffect(() => {
    const controller = new AbortController();
    // eslint-disable-next-line react-hooks/set-state-in-effect -- deliberate loading reset before each fetch
    setState({ loading: true, content: null, engine: null, cached: false, error: null });
    fetch("/api/inbox/ai/summary", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ conversationId: conversation.id, kind }),
      signal: controller.signal,
    })
      .then(async (response) => response.json().catch(() => null))
      .then((payload: { ok?: boolean; content?: string; engine?: "llm" | "extractive"; cached?: boolean; message?: string } | null) => {
        if (!payload?.ok) {
          setState({ loading: false, content: null, engine: null, cached: false, error: payload?.message ?? "Generation failed." });
          return;
        }
        setState({ loading: false, content: payload.content ?? "", engine: payload.engine ?? null, cached: Boolean(payload.cached), error: null });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [conversation.id, conversation.sourceVersion, kind]);

  const items = (state.content ?? "").split("\n").filter((line) => line.trim().startsWith("•"));

  return (
    <section aria-label="Detected requests and deadlines" className="space-y-4">
      <div className="flex gap-1">
        {([
          ["requests", "Requests"],
          ["questions", "Questions"],
          ["deadlines", "Deadlines"],
          ["next-steps", "Next steps"],
        ] as [AiSummaryKind, string][]).map(([id, label]) => (
          <button
            key={id}
            type="button"
            aria-pressed={kind === id}
            onClick={() => setKind(id)}
            className={cn(
              "rounded-full border px-2.5 py-1 text-2xs font-medium transition-colors",
              kind === id ? "border-brand-300 bg-brand-50 text-brand-700" : "border-border text-muted-foreground hover:bg-surface",
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {state.loading ? (
        <div className="space-y-2">
          <Skeleton className="h-3 w-full" />
          <Skeleton className="h-3 w-10/12" />
        </div>
      ) : state.error ? (
        <p className="rounded-lg border border-danger-200 bg-danger-50 p-3 text-xs text-danger-700">{state.error}</p>
      ) : items.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface p-3 text-xs leading-relaxed text-muted-foreground">
          {state.content?.trim() || "Nothing detected in this conversation."}
        </p>
      ) : (
        <ul className="space-y-2">
          {items.map((item, index) => (
            <li key={index} className="flex items-start gap-2 rounded-lg border border-border bg-surface p-2.5">
              <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[9px] font-bold text-brand-700">
                {index + 1}
              </span>
              <p className="min-w-0 flex-1 text-xs leading-relaxed text-foreground">{item.replace(/^\s*•\s*/, "")}</p>
              {kind === "next-steps" ? (
                <Button
                  variant="ghost"
                  size="xs"
                  onClick={async () => {
                    const result = await createFollowUpAction({
                      title: item.replace(/^\s*•\s*/, "").slice(0, 180),
                      conversationId: conversation.id,
                    });
                    onToast({
                      title: result.ok ? "Follow-up created from this step" : "Couldn't create",
                      description: result.message,
                      variant: result.ok ? "success" : "danger",
                    });
                  }}
                >
                  Track
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <div>
        <p className="text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">Follow-ups on this thread</p>
        {conversation.followUps.length === 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            No follow-ups yet. Detected commitments appear here as suggestions you confirm — never as obligations by themselves.
          </p>
        ) : (
          <ul className="mt-2 space-y-2">
            {conversation.followUps.map((followUp) => (
              <li key={followUp.id} className="rounded-lg border border-border p-2.5">
                <div className="flex items-start gap-2">
                  <span
                    className={cn(
                      "mt-0.5 shrink-0 rounded-full px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide",
                      followUp.origin === "confirmed"
                        ? "bg-success-100 text-success-700"
                        : followUp.origin === "user"
                          ? "bg-brand-100 text-brand-700"
                          : "bg-surface-strong text-muted-foreground",
                    )}
                  >
                    {followUp.origin === "confirmed" ? "Confirmed" : followUp.origin === "user" ? "Yours" : "Suggested"}
                  </span>
                  <p className="min-w-0 flex-1 text-xs font-medium leading-snug text-foreground">{followUp.title}</p>
                </div>
                {followUp.dueAt ? (
                  <p className="mt-1 flex items-center gap-1 text-2xs text-subtle-foreground">
                    <Clock className="size-3" aria-hidden="true" />
                    {new Date(followUp.dueAt).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                  </p>
                ) : null}
                <div className="mt-2 flex gap-1.5">
                  {followUp.origin === "ai-suggested" ? (
                    <Button
                      variant="outline"
                      size="xs"
                      onClick={async () => {
                        await confirmFollowUpAction(followUp.id);
                        onToast({ title: "Commitment confirmed", variant: "success" });
                      }}
                    >
                      <CheckCheck aria-hidden="true" />
                      Confirm
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={async () => {
                      await updateFollowUpAction(followUp.id, { status: "done", completionNotes: "Completed from the conversation panel." });
                      onToast({ title: "Marked complete", variant: "success" });
                    }}
                  >
                    Complete
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    onClick={async () => {
                      await updateFollowUpAction(followUp.id, { status: "dismissed" });
                      onToast({ title: "Dismissed", variant: "info" });
                    }}
                  >
                    Dismiss
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ─── Related: contacts + authorized history ──────────────────────────────── */

function RelatedTab({
  conversation,
}: {
  conversation: ConversationDetail;
}) {
  return (
    <section aria-label="Related people and history" className="space-y-5">
      <div>
        <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">
          <Users className="size-3" aria-hidden="true" />
          People in this thread
        </p>
        {conversation.relatedContacts.length === 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">No known contacts yet.</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {conversation.relatedContacts.map((contact) => (
              <li key={contact.id} className="flex items-center gap-2.5 rounded-lg border border-border p-2.5">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-surface-strong text-[10px] font-semibold text-muted-foreground">
                  {getInitials(contact.name) || "?"}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-foreground">{contact.name}</p>
                  <p className="truncate text-2xs text-subtle-foreground">{contact.email}</p>
                </div>
                {contact.lastInteractionAt ? (
                  <span className="shrink-0 text-2xs text-subtle-foreground">
                    {new Date(contact.lastInteractionAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <p className="flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-subtle-foreground">
          <Inbox className="size-3" aria-hidden="true" />
          Other conversations with {conversation.messages[0]?.from.name.split(" ")[0] ?? "them"}
        </p>
        {conversation.relatedConversations.length === 0 ? (
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
            None in your authorized history — this is the only thread with this sender.
          </p>
        ) : (
          <ul className="mt-2 space-y-1">
            {conversation.relatedConversations.map((related) => (
              <li key={related.id}>
                <a
                  href={`/inbox?c=${related.id}`}
                  className="group flex items-start gap-2 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface"
                >
                  <ChevronRight className="mt-0.5 size-3 shrink-0 text-subtle-foreground transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-medium text-foreground">{related.subject}</span>
                    <span className="block truncate text-2xs text-subtle-foreground">{related.snippet}</span>
                  </span>
                  <span className="shrink-0 text-2xs text-subtle-foreground">
                    {new Date(related.lastMessageAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/* ─── Schedule-a-meeting (typed contract, awaiting Phase 3) ──────────────── */

function MeetingSuggestionDialog({ conversation, onClose }: { conversation: ConversationDetail; onClose: () => void }) {
  const suggestion = React.useMemo(() => {
    const participants = [
      ...new Set(
        conversation.messages
          .flatMap((message) => [...(message.isFromOwner ? message.to : [message.from])].map((participant) => participant.email))
          .filter((email) => email && email !== conversation.accountEmailAddress),
      ),
    ];
    return {
      sourceConversationId: conversation.id,
      sourceSubject: conversation.subject,
      title: conversation.subject.replace(/^(re|fwd):\s*/i, "").slice(0, 120),
      participantEmails: participants.slice(0, 5),
      agendaItems: [
        `Continue: ${conversation.subject}`,
        "Open questions from the thread (see Intelligence → Questions)",
      ],
    };
  }, [conversation]);

  const [result, setResult] = React.useState<string | null>(null);
  const [creating, setCreating] = React.useState(false);
  const [createdEventId, setCreatedEventId] = React.useState<string | null>(null);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Schedule a meeting">
      <button type="button" className="absolute inset-0 bg-inverse/40 backdrop-blur-[2px]" aria-label="Close" onClick={onClose} />
      <div className="relative w-full max-w-md animate-zoom-in rounded-2xl border border-border bg-background p-5 shadow-xl">
        <div className="flex items-center gap-2">
          <span className="flex size-8 items-center justify-center rounded-lg border border-brand-100 bg-brand-50 text-brand-600">
            <CalendarPlus className="size-4" aria-hidden="true" />
          </span>
          <h2 className="text-sm font-semibold text-foreground">Schedule a meeting</h2>
        </div>

        <dl className="mt-4 space-y-2.5 text-xs">
          <div>
            <dt className="font-medium text-foreground">Suggested title</dt>
            <dd className="mt-0.5 text-muted-foreground">{suggestion.title || "(from the conversation)"}</dd>
          </div>
          <div>
            <dt className="font-medium text-foreground">Participants (from the thread)</dt>
            <dd className="mt-0.5 text-muted-foreground">{suggestion.participantEmails.join(", ") || "—"}</dd>
          </div>
          <div>
            <dt className="font-medium text-foreground">Suggested agenda</dt>
            <dd className="mt-0.5">
              <ul className="list-inside list-disc space-y-0.5 text-muted-foreground">
                {suggestion.agendaItems.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </dd>
          </div>
        </dl>

        {result ? (
          <p className="mt-4 rounded-lg border border-info-200 bg-info-50 p-3 text-xs leading-relaxed text-info-700">{result}</p>
        ) : null}

        <div className="mt-5 flex justify-end gap-2">
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
          <Button
            size="sm"
            onClick={async () => {
              setCreating(true);
              try {
                const { createMeetingDraftFromConversationAction } = await import("@/app/(app)/calendar/actions");
                const outcome = await createMeetingDraftFromConversationAction({
                  conversationId: suggestion.sourceConversationId,
                  title: suggestion.title,
                  participantEmails: suggestion.participantEmails,
                  agendaItems: suggestion.agendaItems,
                });
                if (outcome.ok) {
                  setCreatedEventId(outcome.eventId);
                  setResult("");
                } else {
                  setResult(outcome.message);
                }
              } finally {
                setCreating(false);
              }
            }}
            disabled={creating || Boolean(createdEventId)}
          >
            {creating ? "Creating…" : createdEventId ? "Draft created" : "Create meeting draft"}
          </Button>
        </div>
        {createdEventId ? (
          <p className="mt-3 text-center text-2xs text-brand-700">
            Tentative draft added to your calendar — open the Calendar to pick the time and send invitations.
          </p>
        ) : (
          <p className="mt-3 text-center text-2xs text-subtle-foreground">
            A tentative draft lands on your calendar linked to this conversation — you confirm the time before any invite is sent.
          </p>
        )}
      </div>
    </div>
  );
}
