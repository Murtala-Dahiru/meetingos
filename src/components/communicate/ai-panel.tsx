"use client";

import * as React from "react";
import { Check, ListPlus, Loader2, Sparkles, X } from "lucide-react";
import { ChatLink } from "@/components/communicate/nav";
import { iconButton, paneHeader, useClock } from "@/components/communicate/shared";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/segmented";
import { api } from "@/lib/communicate/client";
import type { ConversationDetail } from "@/lib/communicate/model";
import type { AiAction, AiPoint, AiSource, AiSummary } from "@/lib/server/communicate/ai";

/** Links back to the messages a statement rests on. */
export function Sources({ sources }: { sources: AiSource[] }) {
  const clock = useClock();
  return (
    <span className="mt-0.5 flex flex-wrap gap-x-2.5">
      {sources.map((source) => (
        <ChatLink key={source.messageId} href={source.href} title={`${source.senderName}: ${source.preview}`} className="rounded-sm text-caption text-brand-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60">{source.senderName}, {clock.time(source.at)}</ChatLink>
      ))}
    </span>
  );
}

const Points = ({ title, points }: { title: string; points: AiPoint[] }) =>
  points.length === 0 ? null : (
    <section>
      <h3 className="text-[13px] font-semibold">{title}</h3>
      <ul className="mt-1.5 space-y-2.5">{points.map((point, index) => <li key={index} className="text-body leading-[21px]">{point.text}<Sources sources={point.sources} /></li>)}</ul>
    </section>
  );

export function AiPanel({ detail, onClose }: { detail: ConversationDetail; onClose: () => void }) {
  const clock = useClock();
  const [scope, setScope] = React.useState<"unread" | "recent">(detail.unread > 1 ? "unread" : "recent");
  const [state, setState] = React.useState<{ busy?: boolean; problem?: string; summary?: AiSummary }>({});
  async function run() {
    setState({ busy: true });
    const result = await api<AiSummary>("ai", { body: { task: "summary", conversationId: detail.id, unread: scope === "unread" } });
    setState(result.ok ? { summary: result.data } : { problem: result.message });
  }
  const { summary } = state;
  const empty = summary && ![...summary.summary, ...summary.decisions, ...summary.questions, ...summary.actions].length;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className={paneHeader}><h2 className="flex-1 text-body font-semibold">Summary by AI</h2><button type="button" className={iconButton} onClick={onClose} aria-label="Close"><X aria-hidden="true" /></button></header>
      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
        <div className="space-y-3">
          <SegmentedControl aria-label="What to summarize" value={scope} onValueChange={setScope} options={[{ value: "unread", label: "What I haven't read" }, { value: "recent", label: "Recent messages" }]} size="sm" />
          <Button size="sm" variant={summary ? "secondary" : "primary"} loading={state.busy} onClick={() => void run()}>{state.busy ? null : <Sparkles aria-hidden="true" />}{summary ? "Summarize again" : "Summarize"}</Button>
        </div>
        <div aria-live="polite" className="space-y-5">
          {state.busy ? <p className="flex items-center gap-2 text-[13px] text-muted-foreground"><Loader2 className="size-4 animate-spin" aria-hidden="true" />Reading the messages…</p> : null}
          {state.problem ? <p className="text-[13px] leading-5 text-muted-foreground">{state.problem}</p> : null}
          {empty ? <p className="text-[13px] text-muted-foreground">There was nothing worth noting in these messages.</p> : null}
          {summary ? (
            <>
              <Points title="In short" points={summary.summary} />
              <Points title="Decisions" points={summary.decisions} />
              <Points title="Open questions" points={summary.questions} />
              {summary.actions.length ? <section><h3 className="text-[13px] font-semibold">Possible follow-ups</h3><ul className="mt-1.5 space-y-3">{summary.actions.map((action, index) => <ActionRow key={index} action={action} conversationId={detail.id} />)}</ul></section> : null}
              <p className="border-t pt-3 text-caption leading-4 text-subtle-foreground">Written by AI from {summary.basis.count} messages, {clock.full(summary.basis.from)} to {clock.full(summary.basis.to)}{summary.basis.truncated ? ". Older messages were left out" : ""}. It can be wrong: check the linked messages.</p>
            </>
          ) : !state.busy && !state.problem ? <p className="text-[13px] leading-5 text-muted-foreground">You get the main points, decisions, open questions and possible follow-ups, each with the messages it comes from. Only you see the result.</p> : null}
        </div>
      </div>
    </div>
  );
}

function ActionRow({ action, conversationId }: { action: AiAction; conversationId: string }) {
  const [state, setState] = React.useState<"idle" | "busy" | "kept" | "failed">("idle");
  async function keep() {
    setState("busy");
    const result = await api("ai", { body: { task: "follow-up", conversationId, title: action.text.slice(0, 200), messageId: action.sources[0]?.messageId, dueAt: action.due } });
    setState(result.ok ? "kept" : "failed");
  }
  return (
    <li className="text-body leading-[21px]">
      {action.text}
      {action.owner || action.due ? <span className="block text-caption text-muted-foreground">{[action.owner, action.due ? `due ${new Date(`${action.due}T12:00`).toLocaleDateString()}` : null].filter(Boolean).join(", ")}</span> : null}
      <Sources sources={action.sources} />
      <Button size="xs" variant="outline" className="mt-1.5" disabled={state === "kept"} loading={state === "busy"} onClick={() => void keep()}>{state === "kept" ? <Check aria-hidden="true" /> : <ListPlus aria-hidden="true" />}{state === "kept" ? "In your follow-ups" : state === "failed" ? "Try again" : "Add to my follow-ups"}</Button>
    </li>
  );
}
