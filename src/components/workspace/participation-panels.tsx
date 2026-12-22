"use client";

/**
 * Participation — polls, questions and the parking lot.
 *
 * Lightweight, respectful participation tools: everyone (guests included)
 * can vote, ask questions and park topics; hosts and the facilitator open
 * and close polls. Poll results are aggregate counts only — no participant
 * scoring, no engagement surveillance.
 */

import * as React from "react";
import {
  BarChart3,
  Circle,
  CircleHelp,
  FileText,
  Flag,
  Gavel,
  HelpCircle,
  ListChecks,
  ListTodo,
  Lock,
  MessageCircleQuestion,
  PenTool,
  Plus,
  Presentation,
  SquareParking,
  ThumbsUp,
  Timer,
  User,
  Vote,
} from "lucide-react";
import {
  Chip,
  EmptyHint,
  IconButton,
  MiniInput,
  PanelHeader,
} from "@/components/workspace/panel-primitives";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import type { PollDTO, ParkingItemDTO, QuestionDTO } from "@/lib/workspace/protocol";

// ---------------------------------------------------------------------------
// Polls
// ---------------------------------------------------------------------------

export function PollsPanel() {
  const { state } = useWorkspace();
  const { polls, permissions } = state;
  const [creating, setCreating] = React.useState(false);
  const open = polls.filter((poll) => poll.status === "open");
  const closed = polls.filter((poll) => poll.status === "closed");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<Vote className="size-4 text-brand-600" aria-hidden="true" />}
        title="Polls"
        count={polls.length}
        actions={
          permissions.canCreatePolls ? (
            <IconButton label="Open a poll" tone="brand" onClick={() => setCreating((value) => !value)}>
              <Plus className="size-4" aria-hidden="true" />
            </IconButton>
          ) : null
        }
      />
      {creating ? <CreatePollForm onDone={() => setCreating(false)} /> : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {polls.length === 0 ? (
          <EmptyHint icon={<Vote className="size-7" aria-hidden="true" />}>
            No polls yet. A poll result never becomes a decision by itself — it informs one.
          </EmptyHint>
        ) : (
          <div className="divide-y">
            {[...open, ...closed].map((poll) => (
              <PollRow key={poll.id} poll={poll} />
            ))}
            {closed.length > 0 && open.length === 0 ? (
              <p className="px-3 py-2 text-[11px] text-muted-foreground">
                <Lock className="mr-1 inline size-3" aria-hidden="true" />
                Closed polls stay for the record.
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

function PollRow({ poll }: { poll: PollDTO }) {
  const { state, mutate } = useWorkspace();
  const canVote = state.permissions.canVote && poll.status === "open";
  const maxCount = Math.max(1, ...poll.results.map((result) => result.count));
  const deadlinePassed = poll.deadlineAt !== null && new Date(poll.deadlineAt).getTime() < Date.now();

  return (
    <div className="px-3 py-2.5">
      <div className="flex items-start gap-2">
        {poll.status === "open" ? (
          <Vote className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden="true" />
        ) : (
          <Lock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium leading-snug">{poll.question}</p>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            by {poll.createdByName}
            {poll.anonymous ? " · anonymous" : ""}
            {poll.deadlineAt && poll.status === "open"
              ? ` · closes ${deadlinePassed ? "any moment" : new Date(poll.deadlineAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
              : ""}
            {poll.totalVotes > 0 ? ` · ${poll.totalVotes} vote${poll.totalVotes > 1 ? "s" : ""}` : ""}
          </p>

          <div className="mt-2 space-y-1.5">
            {poll.results.map((result) => {
              const option = poll.options.find((entry) => entry.id === result.optionId);
              const mine = poll.myVoteOptionId === result.optionId;
              return (
                <div key={result.optionId} className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    {canVote ? (
                      <button
                        type="button"
                        onClick={() => void mutate({ type: "poll.vote", pollId: poll.id, optionId: result.optionId })}
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                          mine
                            ? "border-brand-600 bg-brand-600 text-white"
                            : "border-slate-200 text-foreground hover:border-brand-400 hover:text-brand-700"
                        }`}
                      >
                        {option?.label ?? result.optionId}
                      </button>
                    ) : (
                      <span
                        className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${mine ? "bg-brand-600 text-white" : "bg-muted text-foreground"}`}
                      >
                        {option?.label ?? result.optionId}
                      </span>
                    )}
                    <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted">
                      <div
                        className={`h-full rounded-full ${mine ? "bg-brand-500" : "bg-slate-400"}`}
                        style={{ width: `${(result.count / maxCount) * 100}%` }}
                      />
                    </div>
                    <span className="w-5 shrink-0 text-right text-[11px] font-semibold tabular-nums text-muted-foreground">
                      {result.count}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {poll.status === "open" && state.permissions.canCreatePolls ? (
            <button
              type="button"
              onClick={() => void mutate({ type: "poll.close", pollId: poll.id })}
              className="mt-2 rounded-md border px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
            >
              Close poll
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

function CreatePollForm({ onDone }: { onDone: () => void }) {
  const { mutate } = useWorkspace();
  const [question, setQuestion] = React.useState("");
  const [kind, setKind] = React.useState<"yesno" | "multiple">("yesno");
  const [options, setOptions] = React.useState("");
  const [anonymous, setAnonymous] = React.useState(false);

  async function create() {
    const trimmed = question.trim();
    if (!trimmed) return;
    await mutate({
      type: "poll.create",
      question: trimmed,
      kind,
      options:
        kind === "multiple"
          ? options
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean)
              .slice(0, 10)
              .map((label, index) => ({ id: `o${index + 1}`, label: label.slice(0, 120) }))
          : [],
      anonymous,
    });
    onDone();
  }

  return (
    <div className="space-y-2 border-b bg-slate-50/60 px-3 py-3">
      <MiniInput
        autoFocus
        value={question}
        onChange={(event) => setQuestion(event.target.value)}
        placeholder="Poll question…"
        maxLength={300}
      />
      <div className="flex items-center gap-3 text-xs">
        <label className="flex items-center gap-1.5">
          <input type="radio" checked={kind === "yesno"} onChange={() => setKind("yesno")} className="accent-brand-600" />
          Yes / No
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" checked={kind === "multiple"} onChange={() => setKind("multiple")} className="accent-brand-600" />
          Multiple choice
        </label>
        <label className="ml-auto flex items-center gap-1.5 text-muted-foreground">
          <input type="checkbox" checked={anonymous} onChange={(event) => setAnonymous(event.target.checked)} className="accent-brand-600" />
          Anonymous
        </label>
      </div>
      {kind === "multiple" ? (
        <textarea
          rows={3}
          value={options}
          onChange={(event) => setOptions(event.target.value)}
          placeholder={"One option per line…\nShip this week\nShip next week\nHold"}
          className="w-full resize-none rounded-md border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
        />
      ) : null}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void create()}
          disabled={!question.trim()}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-500 disabled:opacity-50"
        >
          Open poll
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Questions
// ---------------------------------------------------------------------------

export function QuestionsPanel() {
  const { state, mutate } = useWorkspace();
  const { questions, permissions } = state;
  const [text, setText] = React.useState("");
  const openQuestions = questions.filter((question) => question.status === "open");
  const answered = questions.filter((question) => question.status !== "open");

  async function ask() {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    await mutate({ type: "question.ask", text: trimmed, agendaItemId: null });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<MessageCircleQuestion className="size-4 text-brand-600" aria-hidden="true" />}
        title="Questions"
        count={openQuestions.length}
      />
      {permissions.canAskQuestions ? (
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <MiniInput
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void ask();
            }}
            placeholder="Ask a question — it joins the queue…"
            maxLength={500}
          />
          <IconButton label="Submit question" tone="brand" onClick={() => void ask()}>
            <CircleHelp className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {questions.length === 0 ? (
          <EmptyHint icon={<HelpCircle className="size-7" aria-hidden="true" />}>
            No questions yet. Anonymous queue anxiety-free: ask here instead of interrupting.
          </EmptyHint>
        ) : (
          <ul className="divide-y">
            {[...openQuestions, ...answered].map((question) => (
              <QuestionRow key={question.id} question={question} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function QuestionRow({ question }: { question: QuestionDTO }) {
  const { state, mutate } = useWorkspace();
  const mine = question.authorName === state.permissions.actorName;
  const canManage = mine || state.permissions.isFacilitator;

  return (
    <li className="flex items-start gap-2 px-3 py-2">
      <div className="min-w-0 flex-1">
        <p className={`text-sm leading-snug ${question.status === "answered" ? "text-muted-foreground" : "font-medium"}`}>
          {question.text}
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground">
          {question.authorName} · {new Date(question.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </p>
      </div>
      <Chip tone={question.status === "open" ? "sky" : question.status === "answered" ? "green" : "neutral"}>
        {question.status}
      </Chip>
      {canManage && question.status === "open" ? (
        <div className="flex shrink-0 gap-1">
          <IconButton label="Mark answered" onClick={() => void mutate({ type: "question.update", questionId: question.id, status: "answered" })}>
            <ThumbsUp className="size-3.5" aria-hidden="true" />
          </IconButton>
          <IconButton
            label="Dismiss"
            tone="danger"
            onClick={() => void mutate({ type: "question.update", questionId: question.id, status: "dismissed" })}
          >
            <Lock className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </li>
  );
}

// ---------------------------------------------------------------------------
// Parking lot
// ---------------------------------------------------------------------------

export function ParkingPanel() {
  const { state, mutate } = useWorkspace();
  const { parking, permissions } = state;
  const [text, setText] = React.useState("");
  const active = parking.filter((item) => item.status === "parked");
  const resolved = parking.filter((item) => item.status !== "parked");

  async function add() {
    const trimmed = text.trim();
    if (!trimmed) return;
    setText("");
    await mutate({ type: "parking.add", text: trimmed });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<SquareParking className="size-4 text-brand-600" aria-hidden="true" />}
        title="Parking lot"
        count={active.length}
      />
      {permissions.canUseParking ? (
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <MiniInput
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void add();
            }}
            placeholder="Off-topic but important — park it here…"
            maxLength={500}
          />
          <IconButton label="Park topic" tone="brand" onClick={() => void add()}>
            <Plus className="size-4" aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {parking.length === 0 ? (
          <EmptyHint icon={<SquareParking className="size-7" aria-hidden="true" />}>
            Nothing parked. Important tangents get parked here — never silently discarded — and can become agenda items, actions or threads later.
          </EmptyHint>
        ) : (
          <ul className="divide-y">
            {[...active, ...resolved].map((item) => (
              <ParkingRow key={item.id} item={item} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ParkingRow({ item }: { item: ParkingItemDTO }) {
  const { state, mutate } = useWorkspace();
  const mine = item.raisedByName === state.permissions.actorName;
  const canManage = mine || state.permissions.canEditAgenda;
  const parked = item.status === "parked";

  return (
    <li className="px-3 py-2">
      <p className={`text-sm leading-snug ${parked ? "" : "text-muted-foreground line-through"}`}>{item.text}</p>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        <span>{item.raisedByName}</span>
        {!parked ? (
          <Chip tone="green">
            → {item.convertedKind ?? item.status}
          </Chip>
        ) : null}
        {parked && canManage ? (
          <span className="ml-auto flex items-center gap-1">
            <button
              type="button"
              onClick={() =>
                void mutate({
                  type: "parking.update",
                  itemId: item.id,
                  status: "agenda",
                  convertedKind: "agenda",
                })
              }
              className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium hover:bg-muted"
            >
              → agenda
            </button>
            <button
              type="button"
              onClick={() =>
                void mutate({
                  type: "parking.update",
                  itemId: item.id,
                  status: "action",
                  convertedKind: "action",
                })
              }
              className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium hover:bg-muted"
            >
              → action
            </button>
            <button
              type="button"
              onClick={() => void mutate({ type: "parking.update", itemId: item.id, status: "dismissed" })}
              className="rounded-md border px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground hover:bg-muted"
            >
              dismiss
            </button>
          </span>
        ) : null}
      </div>
    </li>
  );
}

// ---------------------------------------------------------------------------
// Activity timeline
// ---------------------------------------------------------------------------

const TIMELINE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  agenda: ListChecks,
  decision: Gavel,
  action: ListTodo,
  poll: Vote,
  document: FileText,
  canvas: PenTool,
  parking: SquareParking,
  timer: Timer,
  stage: Presentation,
  outcome: Flag,
  participant: User,
  recording: Circle,
};

export function TimelinePanel() {
  const { state } = useWorkspace();
  const { timeline } = state;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader icon={<BarChart3 className="size-4 text-brand-600" aria-hidden="true" />} title="Activity" count={timeline.length} />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {timeline.length === 0 ? (
          <EmptyHint icon={<BarChart3 className="size-7" aria-hidden="true" />}>
            The meeting's story so far will appear here — decisions, actions, polls, documents, joins.
          </EmptyHint>
        ) : (
          <ol className="relative space-y-0 px-3 py-2">
            {timeline.map((event, index) => {
              const Icon = TIMELINE_ICONS[event.kind] ?? Circle;
              return (
                <li key={event.id} className="relative flex gap-2.5 pb-3">
                  {index < timeline.length - 1 ? (
                    <span className="absolute left-[11px] top-6 h-full w-px bg-border" aria-hidden="true" />
                  ) : null}
                  <span className="relative z-10 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted">
                    <Icon className="size-3.5 text-muted-foreground" />
                  </span>
                  <div className="min-w-0 pt-0.5">
                    <p className="text-xs leading-snug">
                      <span className="font-semibold">{event.actorName || "MeetingOS"}</span> {event.text}
                    </p>
                    <p className="text-[10px] text-muted-foreground">
                      {new Date(event.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                    </p>
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>
    </div>
  );
}

