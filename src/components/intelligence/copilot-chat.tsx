"use client";

import { copyText } from "@/lib/copy";
import * as React from "react";
import Link from "next/link";
import {
  ArrowUp,
  Check,
  Copy,
  FileText,
  ArrowUpRight,
  RefreshCw,
  Square,
  ThumbsDown,
  ThumbsUp,
  TriangleAlert,
  Sparkles,
} from "lucide-react";
import { PersonTrigger } from "@/components/people/person-popover";
import { personOfHref } from "@/lib/people/identity";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  SUGGESTED_QUESTIONS,
  formatDateLabel,
  streamCopilot,
  type CitationSource,
  type CopilotContext,
} from "@/lib/ai/client";

/**
 * The Copilot conversation surface — used full-page in the Intelligence Hub
 * and compact in the contextual panel. Streaming, cancellable, regenerable,
 * with source cards and feedback; every answer is traceable to its sources.
 */

interface ChatMessage {
  key: string;
  role: "user" | "assistant";
  content: string;
  sources: CitationSource[];
  messageId?: string;
  engine?: string;
  feedback?: "up" | "down" | null;
}

type StreamError = { code: string; message: string } | null;

export function CopilotChat({
  context,
  conversationId,
  onConversationIdChange,
  compact = false,
  pendingQuestion = null,
  onPendingQuestionConsumed,
  suggestions,
}: {
  context: CopilotContext;
  conversationId: string | null;
  onConversationIdChange: (id: string | null) => void;
  compact?: boolean;
  /** Pre-filled question (e.g. from the Home command bar) — sent once, then consumed. */
  pendingQuestion?: string | null;
  onPendingQuestionConsumed?: () => void;
  /** Overrides the suggested questions shown in the empty state. */
  suggestions?: string[];
}) {
  const [messages, setMessages] = React.useState<ChatMessage[]>([]);
  const [question, setQuestion] = React.useState("");
  const [streaming, setStreaming] = React.useState(false);
  const [streamText, setStreamText] = React.useState("");
  const [streamSources, setStreamSources] = React.useState<CitationSource[]>([]);
  const [error, setError] = React.useState<StreamError>(null);
  const [lastQuestion, setLastQuestion] = React.useState<string | null>(null);
  const [proposals, setProposals] = React.useState<
    { id: string; kind: string; title: string; description: string }[]
  >([]);
  const [proposalResults, setProposalResults] = React.useState<
    Record<string, { status: string; message: string; targetRef?: string | null }>
  >({});
  const [extracting, setExtracting] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const scrollRef = React.useRef<HTMLDivElement>(null);
  const historyRef = React.useRef<{ role: "user" | "assistant"; content: string }[]>([]);

  const scrollToBottom = React.useCallback(() => {
    requestAnimationFrame(() => {
      const el = scrollRef.current;
      if (el) el.scrollTop = el.scrollHeight;
    });
  }, []);

  const send = React.useCallback(
    async (raw: string, opts?: { replaceHistory?: boolean }) => {
      const q = raw.trim();
      if (!q || streaming) return;
      setError(null);
      setLastQuestion(q);
      setQuestion("");
      setMessages((prev) => [...prev, { key: `u-${Date.now()}`, role: "user", content: q, sources: [] }]);
      setStreaming(true);
      setStreamText("");
      setStreamSources([]);
      scrollToBottom();

      const history = opts?.replaceHistory
        ? []
        : historyRef.current.slice(-6);
      const controller = new AbortController();
      abortRef.current = controller;
      let answer = "";
      let sources: CitationSource[] = [];
      let messageId = "";
      let conversation = conversationId;
      let streamError: StreamError = null;

      try {
        for await (const event of streamCopilot(
          {
            question: q,
            contextType: context.contextType,
            contextId: context.contextId,
            conversationId: conversation,
            history,
          },
          controller.signal,
        )) {
          if (event.type === "conversation") {
            conversation = event.conversationId;
            if (event.conversationId !== conversationId) onConversationIdChange(event.conversationId);
          } else if (event.type === "sources") {
            sources = event.sources;
            setStreamSources(event.sources);
          } else if (event.type === "delta") {
            answer += event.text;
            setStreamText((prev) => prev + event.text);
            scrollToBottom();
          } else if (event.type === "done") {
            answer = event.answer || answer;
            messageId = event.messageId;
          } else if (event.type === "error") {
            streamError = { code: event.code, message: event.message };
          }
        }
      } catch (err) {
        if ((err as Error).name !== "AbortError") {
          streamError = { code: "network", message: "The connection was interrupted. Please try again." };
        }
      }

      abortRef.current = null;
      setStreaming(false);
      setStreamText("");
      setStreamSources([]);

      if (streamError) {
        setError(streamError);
        // Keep a partial answer if any streamed before the error; otherwise
        // keep the user message visible so "Try again" makes sense.
        if (answer.trim()) {
          setMessages((prev) => [
            ...prev,
            { key: `a-${Date.now()}`, role: "assistant", content: answer, sources, engine: "llm" },
          ]);
        }
      } else if (answer.trim()) {
        setMessages((prev) => [
          ...prev,
          { key: `a-${Date.now()}`, role: "assistant", content: answer, sources, messageId, engine: "llm" },
        ]);
        historyRef.current = opts?.replaceHistory
          ? [{ role: "user", content: q }, { role: "assistant", content: answer }]
          : [...historyRef.current, { role: "user", content: q }, { role: "assistant", content: answer }];
      }
      scrollToBottom();
    },
    [context, conversationId, historyRef, onConversationIdChange, scrollToBottom, streaming],
  );

  const onCancel = () => {
    abortRef.current?.abort();
  };

  // Fire a pre-filled question from an external trigger (Home command bar).
  React.useEffect(() => {
    if (!pendingQuestion || streaming) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- external trigger sends the pre-filled question once
    void send(pendingQuestion);
    onPendingQuestionConsumed?.();
  }, [pendingQuestion, streaming, send, onPendingQuestionConsumed]);

  const regenerate = () => {
    if (!lastQuestion) return;
    // Drop the last user+assistant pair and re-ask.
    setMessages((prev) => {
      const copy = [...prev];
      while (copy.length > 0 && copy[copy.length - 1]!.role === "assistant") copy.pop();
      if (copy.length > 0 && copy[copy.length - 1]!.role === "user") copy.pop();
      return copy;
    });
    const hist = historyRef.current.slice(0, -2);
    historyRef.current = hist;
    send(lastQuestion, { replaceHistory: true });
  };

  const extractProposals = async () => {
    if (!conversationId || extracting || streaming) return;
    setExtracting(true);
    try {
      const response = await fetch("/api/ai/actions/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversationId }),
      });
      const data = await response.json();
      if (data.ok) setProposals(data.proposals ?? []);
    } catch {
      /* non-fatal */
    } finally {
      setExtracting(false);
    }
  };

  const decideProposal = async (proposalId: string, decision: "approve" | "reject") => {
    setProposalResults((prev) => ({ ...prev, [proposalId]: { status: "pending", message: decision === "approve" ? "Executing…" : "Rejecting…" } }));
    try {
      const response = await fetch(`/api/ai/actions/${proposalId}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision }),
      });
      const data = await response.json();
      setProposalResults((prev) => ({
        ...prev,
        [proposalId]: { status: data.status ?? (data.ok ? "done" : "failed"), message: data.message ?? "Done.", targetRef: data.targetRef },
      }));
    } catch {
      setProposalResults((prev) => ({
        ...prev,
        [proposalId]: { status: "failed", message: "The request failed." },
      }));
    }
  };

  const sendFeedback = async (message: ChatMessage, value: "up" | "down") => {
    if (!message.messageId) return;
    setMessages((prev) =>
      prev.map((m) => (m.key === message.key ? { ...m, feedback: value } : m)),
    );
    await fetch("/api/ai/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messageId: message.messageId, feedback: value }),
    }).catch(() => {});
  };

  const empty = messages.length === 0 && !streaming;

  return (
    <div className={cn("flex min-h-0 flex-1 flex-col", compact ? "h-full" : "h-full")}>
      {/* Context indicator */}
      <div className="flex items-center justify-between gap-2 border-b bg-surface px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <Sparkles className="size-3.5 shrink-0 text-brand-500" aria-hidden="true" />
          <span className="truncate">
            Context: <span className="font-medium text-foreground">{context.label}</span>
            <span className="text-subtle-foreground"> · answers cite your authorized records</span>
          </span>
        </div>
        {messages.length > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setMessages([]);
              setStreamText("");
              setStreamSources([]);
              setError(null);
              setLastQuestion(null);
              setProposals([]);
              setProposalResults({});
              historyRef.current = [];
              onConversationIdChange(null);
            }}
          >
            New conversation
          </Button>
        )}
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {empty ? (
          <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center gap-6">
            <div>
              <p className={cn("text-balance font-semibold leading-[1.1] tracking-[-0.03em] text-foreground", compact ? "text-[22px]" : "text-[30px] sm:text-[40px]")}>
                What do you need to know?
              </p>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                Answers are grounded in your authorized meetings, decisions, actions, notes and inbox — with
                citations you can open.
              </p>
            </div>
            <div className={cn("grid w-full gap-2", !compact && "sm:grid-cols-2")}>
              {(suggestions ?? SUGGESTED_QUESTIONS).slice(0, compact ? 3 : 6).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => send(s)}
                  className="group flex items-center justify-between gap-3 rounded-lg border bg-background px-3.5 py-2.5 text-left text-sm max-sm:nth-[n+5]:hidden text-foreground transition-colors hover:border-border-strong hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
                >
                  {s}
                  <ArrowUpRight className="size-3.5 shrink-0 text-subtle-foreground transition-colors group-hover:text-foreground" aria-hidden="true" />
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="mx-auto flex max-w-2xl flex-col gap-5">
            {messages.map((message) =>
              message.role === "user" ? (
                <div key={message.key} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl rounded-br-md bg-brand-600 px-4 py-2.5 text-sm text-white">
                    {message.content}
                  </div>
                </div>
              ) : (
                <div key={message.key} className="flex flex-col gap-2.5">
                  <div className="rounded-2xl rounded-bl-md border bg-surface px-4 py-3 text-sm leading-relaxed text-foreground">
                    <RichAnswer content={message.content} sources={message.sources} />
                  </div>
                  {message.sources.length > 0 && (
                    <SourceCards sources={message.sources} collapsedByDefault={compact} />
                  )}
                  <div className="flex items-center gap-1">
                    <FeedbackButtons message={message} onFeedback={sendFeedback} />
                    <CopyButton text={message.content} />
                    {!streaming && message === messages[messages.length - 1] && lastQuestion && (
                      <>
                        <Button variant="ghost" size="icon-sm" onClick={regenerate} aria-label="Regenerate answer" title="Regenerate">
                          <RefreshCw aria-hidden="true" />
                        </Button>
                        {conversationId && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={extractProposals}
                            disabled={extracting}
                            title="Turn this answer into actionable proposals"
                          >
                            {extracting ? "Suggesting…" : "Suggest actions"}
                          </Button>
                        )}
                      </>
                    )}
                    <span className="ml-1 text-[11px] text-subtle-foreground">
                      {message.engine === "llm" ? "AI-generated · check citations" : ""}
                    </span>
                  </div>
                </div>
              ),
            )}

            {/* Streaming bubble */}
            {streaming && (
              <div className="flex flex-col gap-2.5">
                {(streamText || streamSources.length > 0) && (
                  <div className="rounded-2xl rounded-bl-md border bg-surface px-4 py-3 text-sm leading-relaxed text-foreground">
                    {streamText ? (
                      <RichAnswer content={streamText} sources={streamSources} />
                    ) : (
                      <span className="inline-flex items-center gap-2 text-muted-foreground">
                        <span className="size-1.5 animate-pulse rounded-full bg-brand-500" />
                        Searching your records…
                      </span>
                    )}
                    <span className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-brand-500 align-text-bottom" />
                  </div>
                )}
                {!streamText && streamSources.length === 0 && (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <span className="size-1.5 animate-pulse rounded-full bg-brand-500" />
                    Retrieving sources…
                  </div>
                )}
                {streamSources.length > 0 && (
                  <SourceCards sources={streamSources} collapsedByDefault={compact} />
                )}
              </div>
            )}

            {/* Safe-action proposals */}
            {proposals.length > 0 && (
              <div className="flex flex-col gap-2">
                <p className="text-xs font-medium text-muted-foreground">
                  Suggested actions — nothing happens until you approve
                </p>
                {proposals.map((proposal) => {
                  const result = proposalResults[proposal.id];
                  return (
                    <div key={proposal.id} className="rounded-xl border bg-surface px-3.5 py-3">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">{proposal.title}</p>
                          {proposal.description && (
                            <p className="mt-0.5 line-clamp-3 text-xs leading-relaxed text-muted-foreground">
                              {proposal.description}
                            </p>
                          )}
                        </div>
                        {!result && (
                          <div className="flex shrink-0 gap-1.5">
                            <Button size="sm" variant="outline" onClick={() => decideProposal(proposal.id, "reject")}>
                              Reject
                            </Button>
                            <Button size="sm" onClick={() => decideProposal(proposal.id, "approve")}>
                              Approve
                            </Button>
                          </div>
                        )}
                      </div>
                      {result && (
                        <p
                          className={cn(
                            "mt-2 flex items-center gap-2 text-xs",
                            result.status === "executed" || result.status === "done" ? "text-success-700" : result.status === "rejected" ? "text-muted-foreground" : "text-danger-700",
                          )}
                        >
                          {result.status === "executed" && <Check className="size-3.5" aria-hidden="true" />}
                          {result.message}
                          {result.targetRef && (result.status === "executed" || result.status === "done") && (
                            <Link href={result.targetRef} className="font-medium text-brand-700 hover:underline">
                              Open
                            </Link>
                          )}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {/* Error */}
            {error && (
              <div className="flex items-start gap-3 rounded-xl border border-danger-200 bg-danger-50 px-4 py-3 text-sm text-danger-700" role="alert">
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <div className="flex-1">
                  <p className="font-medium">
                    {error.code === "ai-unavailable"
                      ? "AI is not configured on this server"
                      : error.code === "budget-exhausted"
                        ? "Daily AI limit reached"
                        : "Something went wrong"}
                  </p>
                  <p className="mt-0.5 text-danger-700">{error.message}</p>
                  {lastQuestion && error.code !== "ai-unavailable" && error.code !== "budget-exhausted" && (
                    <Button variant="outline" size="sm" className="mt-2" onClick={() => send(lastQuestion)}>
                      <RefreshCw aria-hidden="true" /> Try again
                    </Button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Composer */}
      <div className="border-t bg-background px-4 py-3">
        <form
          className="mx-auto flex max-w-2xl items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            send(question);
          }}
        >
          <label className="sr-only" htmlFor="copilot-input">
            Ask the Copilot
          </label>
          <textarea
            id="copilot-input"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send(question);
              }
            }}
            rows={compact ? 1 : 2}
            placeholder="Ask about meetings, decisions, actions, emails…"
            className="max-h-32 min-h-9 flex-1 resize-none rounded-xl border bg-surface px-3.5 py-2 text-sm text-foreground placeholder:text-subtle-foreground focus:outline-none focus:ring-2 focus:ring-brand-500/60"
          />
          {streaming ? (
            <Button type="button" variant="outline" size="icon" onClick={onCancel} aria-label="Cancel generation" title="Cancel">
              <Square className="size-4" aria-hidden="true" />
            </Button>
          ) : (
            <Button type="submit" size="icon" disabled={!question.trim()} aria-label="Send question">
              <ArrowUp className="size-4" aria-hidden="true" />
            </Button>
          )}
        </form>
        <p className="mx-auto mt-2 max-w-2xl text-[11px] text-subtle-foreground">
          The Copilot only answers from records you can access. It can be wrong — open the cited
          sources before acting on anything important.
        </p>
      </div>
    </div>
  );
}

/* ─── Rich answer rendering (light, dependency-free) ───────────────────────── */

function RichAnswer({ content, sources }: { content: string; sources: CitationSource[] }) {
  const lines = content.split("\n");
  return (
    <div className="flex flex-col gap-1.5">
      {lines.map((line, i) => {
        const trimmed = line.trim();
        if (!trimmed) return null;
        const bullet = /^[-•*]\s+/.test(trimmed);
        const numbered = /^\d+[.)]\s+/.test(trimmed);
        if (bullet) {
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" aria-hidden="true" />
              <p>
                <InlineText text={trimmed.replace(/^[-•*]\s+/, "")} sources={sources} />
              </p>
            </div>
          );
        }
        if (numbered) {
          const match = trimmed.match(/^(\d+)[.)]\s+(.*)$/);
          return (
            <div key={i} className="flex gap-2 pl-1">
              <span className="min-w-4 shrink-0 text-brand-500">{match?.[1]}.</span>
              <p>
                <InlineText text={match?.[2] ?? trimmed} sources={sources} />
              </p>
            </div>
          );
        }
        return (
          <p key={i}>
            <InlineText text={trimmed} sources={sources} />
          </p>
        );
      })}
    </div>
  );
}

/** Renders text with **bold** and [S1] citation chips. */
function InlineText({ text, sources }: { text: string; sources: CitationSource[] }) {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|\[S\d+\])/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let key = 0;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith("**")) {
      parts.push(
        <strong key={key++} className="font-semibold">
          {token.slice(2, -2)}
        </strong>,
      );
    } else {
      const ref = token.slice(1, -1);
      const source = sources.find((s) => s.ref === ref);
      parts.push(
        <span
          key={key++}
          className="mx-0.5 inline-flex items-center rounded bg-brand-50 px-1.5 py-px align-middle text-[11px] font-medium text-brand-700"
          title={source ? `${source.label}: ${source.title}` : ref}
        >
          <FileText className="mr-0.5 size-3" aria-hidden="true" />
          {ref}
        </span>,
      );
    }
    last = match.index + token.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

/* ─── Source cards ─────────────────────────────────────────────────────────── */

function SourceCards({
  sources,
  collapsedByDefault,
}: {
  sources: CitationSource[];
  collapsedByDefault: boolean;
}) {
  const [open, setOpen] = React.useState(!collapsedByDefault);
  return (
    <div className="flex flex-col gap-1.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-fit items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
        aria-expanded={open}
      >
        <FileText className="size-3.5" aria-hidden="true" />
        {sources.length} {sources.length === 1 ? "source" : "sources"}
        <span aria-hidden="true">{open ? "▴" : "▾"}</span>
      </button>
      {open && (
        <div className="grid gap-1.5 sm:grid-cols-2">
          {sources.map((source) => {
            const person = personOfHref(source.url);
            const card = "group rounded-lg border bg-surface px-3 py-2 text-left transition-colors hover:border-brand-300";
            const content = (
              <>
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-[11px] font-medium text-brand-600">
                    {source.ref}
                    <span className="text-subtle-foreground">·</span>
                    {source.label}
                  </span>
                  {source.via === "structured" && (
                    <Badge variant="brand" size="sm">exact</Badge>
                  )}
                </div>
                <p className="mt-1 line-clamp-2 text-xs font-medium text-foreground group-hover:underline">
                  {source.title}
                </p>
                {source.excerpt && (
                  <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-muted-foreground">
                    {source.excerpt}
                  </p>
                )}
                {formatDateLabel(source.dateIso) && (
                  <p className="mt-1 text-[11px] text-subtle-foreground">{formatDateLabel(source.dateIso)}</p>
                )}
              </>
            );
            return person ? (
              <PersonTrigger key={source.ref} person={person} name={source.title} label={`${source.ref}, ${source.title}. Show profile`} className={card}>{content}</PersonTrigger>
            ) : (
              <Link key={source.ref} href={source.url} className={card}>{content}</Link>
            );
          })}
        </div>
      )}
    </div>
  );
}

/* ─── Small controls ───────────────────────────────────────────────────────── */

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = React.useState(false);
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="Copy answer"
      title="Copy"
      onClick={async () => {
        if (!(await copyText(text))) return;
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
    >
      {copied ? <Check className="size-4 text-success-600" aria-hidden="true" /> : <Copy aria-hidden="true" />}
    </Button>
  );
}

function FeedbackButtons({
  message,
  onFeedback,
}: {
  message: ChatMessage;
  onFeedback: (message: ChatMessage, value: "up" | "down") => void;
}) {
  return (
    <div className="flex items-center gap-0.5">
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Helpful"
        title="Helpful"
        onClick={() => onFeedback(message, "up")}
        className={message.feedback === "up" ? "text-success-600" : ""}
      >
        <ThumbsUp aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Not helpful"
        title="Not helpful"
        onClick={() => onFeedback(message, "down")}
        className={message.feedback === "down" ? "text-danger-700" : ""}
      >
        <ThumbsDown aria-hidden="true" />
      </Button>
    </div>
  );
}
