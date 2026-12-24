"use client";

/**
 * The live agenda — the meeting's shared run sheet.
 *
 * Everything on the agenda is collaborative in real time: anyone with edit
 * rights can add, edit, reorder and complete items, and everyone sees the
 * same active topic and countdown. The facilitator starts topics and runs the
 * timer; a host decides who that is.
 */

import * as React from "react";
import {
  AlarmClock,
  ChevronDown,
  ChevronUp,
  Clock,
  ListChecks,
  Pause,
  Play,
  Plus,
  SkipForward,
  Square,
  Timer as TimerIcon,
  Trash2,
} from "lucide-react";
import {
  Chip,
  EmptyHint,
  IconButton,
  MiniInput,
  PanelHeader,
  formatCountdown,
} from "@/components/workspace/panel-primitives";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import type { WorkspaceOpInput, WorkspaceState } from "@/lib/workspace/protocol";
import { timeLeft } from "@/lib/workspace/timer";

const STATUS_TONE = {
  planned: "neutral",
  active: "brand",
  done: "green",
  parked: "amber",
} as const;

export function AgendaPanel({ compact = false }: { compact?: boolean }) {
  const { state, mutate } = useWorkspace();
  const { agenda, permissions, workspace } = state;
  const canEdit = permissions.canEditAgenda;
  const over = state.meeting.status === "completed";
  const [adding, setAdding] = React.useState(false);
  const [title, setTitle] = React.useState("");

  async function addItem() {
    const trimmed = title.trim();
    if (!trimmed) return;
    const outcome = await mutate({ type: "agenda.add", title: trimmed });
    // The field stays open: agendas are usually typed in one go.
    if (outcome.ok) setTitle("");
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<ListChecks className="size-4 text-brand-600" aria-hidden="true" />}
        title="Agenda"
        count={agenda.length}
        actions={
          canEdit ? (
            <IconButton label="Add agenda item" tone="brand" onClick={() => setAdding((open) => !open)}>
              <Plus className="size-4" aria-hidden="true" />
            </IconButton>
          ) : null
        }
      />

      {workspace.timer ? <SharedTimer /> : null}

      {adding ? (
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <MiniInput
            autoFocus
            value={title}
            placeholder="Discussion topic…"
            maxLength={200}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void addItem();
              if (event.key === "Escape") {
                setAdding(false);
                setTitle("");
              }
            }}
          />
          <button
            type="button"
            onClick={() => void addItem()}
            className="shrink-0 rounded-md bg-ink px-2.5 py-1.5 text-xs font-semibold text-ink-foreground hover:bg-ink-hover"
          >
            Add
          </button>
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {agenda.length === 0 ? (
          <EmptyHint icon={<ListChecks className="size-7" aria-hidden="true" />}>
            No agenda yet.{" "}
            {canEdit ? "Add the first discussion topic to give this meeting a run sheet." : "The host hasn't added topics yet."}
          </EmptyHint>
        ) : (
          <ol className="divide-y">
            {agenda.map((item, index) => (
              <AgendaRow
                key={item.id}
                item={item}
                index={index}
                total={agenda.length}
                orderedIds={agenda.map((entry) => entry.id)}
                compact={compact}
                canEdit={canEdit}
                canFacilitate={permissions.isFacilitator && !over}
                isActive={item.id === workspace.activeAgendaItemId}
                onOp={(op) => void mutate(op)}
              />
            ))}
          </ol>
        )}
      </div>
      {!over && (permissions.isFacilitator || permissions.isHost) ? <FacilitatorBar /> : null}
    </div>
  );
}

function AgendaRow({
  item,
  index,
  total,
  orderedIds,
  compact,
  canEdit,
  canFacilitate,
  isActive,
  onOp,
}: {
  item: WorkspaceState["agenda"][number];
  index: number;
  total: number;
  orderedIds: string[];
  compact: boolean;
  canEdit: boolean;
  canFacilitate: boolean;
  isActive: boolean;
  onOp: (op: WorkspaceOpInput) => void;
}) {
  function move(to: number) {
    const ids = [...orderedIds];
    const [moved] = ids.splice(index, 1);
    if (moved === undefined) return;
    ids.splice(to, 0, moved);
    onOp({ type: "agenda.reorder", orderedIds: ids });
  }
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(item);

  function save() {
    setEditing(false);
    if (draft.title.trim() && draft.title !== item.title) {
      onOp({ type: "agenda.update", itemId: item.id, patch: { title: draft.title.trim() } });
    }
  }

  return (
    <li
      className={
        isActive
          ? "group/agenda border-l-2 border-brand-500 bg-brand-50/60 px-4 py-3"
          : "group/agenda border-l-2 border-transparent px-4 py-3 transition-colors hover:bg-surface/70"
      }
    >
      <div className="flex items-start gap-2">
        <span className="mt-px w-5 shrink-0 text-[12px] leading-5 tabular-nums text-subtle-foreground">
          {index + 1}
        </span>
        <div className="min-w-0 flex-1">
          {editing ? (
            <MiniInput
              autoFocus
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              onBlur={save}
              onKeyDown={(event) => {
                if (event.key === "Enter") save();
                if (event.key === "Escape") {
                  setDraft(item);
                  setEditing(false);
                }
              }}
            />
          ) : (
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                setDraft(item);
                setEditing(true);
              }}
              className={`block w-full text-left text-[14px] font-medium leading-5 text-foreground ${
                item.status === "done" ? "text-muted-foreground" : ""
              } ${canEdit ? "hover:underline decoration-dotted" : "cursor-default"}`}
            >
              {item.title}
            </button>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-caption text-muted-foreground empty:hidden">
            {item.status !== "planned" && item.status !== "active" ? <Chip tone={STATUS_TONE[item.status]}><span className="first-letter:uppercase">{item.status}</span></Chip> : null}
            {item.presenterName ? <span>{item.presenterName}</span> : null}
            {item.timeAllocationMin ? (
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" aria-hidden="true" />
                {item.timeAllocationMin} min
              </span>
            ) : null}
            {item.priority === "high" ? <Chip tone="red">high</Chip> : null}
            {item.decisionCount > 0 ? <Chip tone="green">{item.decisionCount} decision{item.decisionCount > 1 ? "s" : ""}</Chip> : null}
            {item.actionCount > 0 ? <Chip tone="sky">{item.actionCount} action{item.actionCount > 1 ? "s" : ""}</Chip> : null}
            {item.documentCount > 0 ? <span>{item.documentCount} doc{item.documentCount > 1 ? "s" : ""}</span> : null}
          </div>

          {item.description && !compact ? (
            <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover/agenda:opacity-100 [@media(hover:none)]:opacity-100">
          {canFacilitate && !isActive ? (
            <button
              type="button"
              onClick={() => onOp({ type: "facilitate.setActive", agendaItemId: item.id })}
              className="mr-1 rounded-md border bg-background px-2 py-1 text-caption font-medium text-foreground hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500/60"
            >
              Start topic
            </button>
          ) : null}
          {canEdit ? (
            <>
              <IconButton label="Move up" disabled={index === 0} onClick={() => move(index - 1)}>
                <ChevronUp className="size-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton label="Move down" disabled={index === total - 1} onClick={() => move(index + 1)}>
                <ChevronDown className="size-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton
                label={item.status === "done" ? "Mark as planned" : "Mark done"}
                onClick={() =>
                  onOp({
                    type: "agenda.update",
                    itemId: item.id,
                    patch: { status: item.status === "done" ? "planned" : "done" },
                  })
                }
              >
                <ListChecks className="size-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Remove item"
                tone="danger"
                onClick={() => onOp({ type: "agenda.remove", itemId: item.id })}
              >
                <Trash2 className="size-3.5" aria-hidden="true" />
              </IconButton>
            </>
          ) : null}
        </div>
      </div>

      {isActive ? <p className="ml-7 mt-1 text-caption font-medium text-brand-700">Discussing now</p> : null}
    </li>
  );

}

export function SharedTimer() {
  const { state, mutate } = useWorkspace();
  const timer = state.workspace.timer;
  const [now, setNow] = React.useState(() => Date.now());
  const canFacilitate = state.permissions.isFacilitator;

  React.useEffect(() => {
    if (!timer?.running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [timer?.running]);

  if (!timer) return null;
  const remaining = timeLeft(timer, Math.max(now, timer.startedAtMs ?? 0));
  const overtime = remaining !== null && remaining < 0;

  return (
    <div
      className={`flex items-center gap-2 border-b px-3 py-2 ${overtime ? "bg-danger-50" : "bg-surface"}`}
    >
      <TimerIcon className={`size-4 ${overtime ? "text-danger-500" : "text-brand-600"}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-muted-foreground">
          {timer.kind === "agenda" ? "Topic timer" : timer.kind === "break" ? "Break" : "Meeting timer"}
        </p>
        <p className={`font-mono text-lg font-semibold tabular-nums leading-none ${overtime ? "text-danger-700" : ""}`}>
          {formatCountdown(remaining)}
          {overtime ? <span className="ml-2 text-xs font-semibold">overtime</span> : null}
        </p>
      </div>
      {canFacilitate ? (
        <div className="flex items-center gap-1">
          {timer.running ? (
            <>
              <IconButton
                label="Pause timer"
                onClick={() => void mutate({ type: "facilitate.timer", action: "pause", kind: timer.kind })}
              >
                <Pause className="size-4" aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Extend 5 minutes"
                onClick={() => void mutate({ type: "facilitate.timer", action: "extend", kind: timer.kind, durationMs: 5 * 60_000 })}
              >
                <AlarmClock className="size-4" aria-hidden="true" />
              </IconButton>
            </>
          ) : (
            <IconButton
              label="Resume timer"
              onClick={() => void mutate({ type: "facilitate.timer", action: "resume", kind: timer.kind })}
            >
              <Play className="size-4" aria-hidden="true" />
            </IconButton>
          )}
          <IconButton
            label="Stop timer"
            tone="danger"
            onClick={() => void mutate({ type: "facilitate.timer", action: "stop", kind: timer.kind })}
          >
            <Square className="size-3.5" aria-hidden="true" />
          </IconButton>
        </div>
      ) : null}
    </div>
  );
}

/** Steering the meeting: the next topic, the timer, and who does it. */
function FacilitatorBar() {
  const { state, mutate } = useWorkspace();
  const { agenda, people, permissions, workspace } = state;
  const [minutes, setMinutes] = React.useState<number | null>(null);
  const active = agenda.find((item) => item.id === workspace.activeAgendaItemId);
  const next = agenda.find((item) => item.status === "planned" && (!active || item.position > active.position)) ?? agenda.find((item) => item.status === "planned");
  // The time planned for the topic, unless someone types another.
  const length = minutes ?? active?.timeAllocationMin ?? 10;

  return (
    <div className="shrink-0 space-y-2 border-t bg-surface/60 px-3 py-2.5 text-xs">
      {permissions.isFacilitator ? (
        <div className="flex flex-wrap items-center gap-2">
          {next ? (
            <button
              type="button"
              onClick={() => void mutate({ type: "facilitate.setActive", agendaItemId: next.id })}
              className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-ink px-2.5 py-1.5 font-semibold text-ink-foreground hover:bg-ink-hover"
            >
              <SkipForward className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{active ? "Next" : "Start"}: {next.title}</span>
            </button>
          ) : active ? (
            <button
              type="button"
              onClick={() => void mutate({ type: "agenda.update", itemId: active.id, patch: { status: "done" } })}
              className="rounded-md bg-ink px-2.5 py-1.5 font-semibold text-ink-foreground hover:bg-ink-hover"
            >
              Finish the last topic
            </button>
          ) : null}
          {workspace.timer ? null : (
            <span className="ml-auto flex items-center gap-1.5">
              <MiniInput
                type="number"
                min={1}
                max={240}
                value={length}
                onChange={(event) => setMinutes(Math.max(1, Math.min(240, Number(event.target.value) || 1)))}
                className="w-14 px-1.5 py-1 text-center"
                aria-label="Timer length in minutes"
              />
              min
              <button
                type="button"
                onClick={() =>
                  void mutate({
                    type: "facilitate.timer",
                    action: "start",
                    kind: active ? "agenda" : "meeting",
                    durationMs: length * 60_000,
                    agendaItemId: active?.id ?? null,
                  })
                }
                className="rounded-md border bg-background px-2 py-1 font-medium hover:bg-surface-strong"
              >
                Start timer
              </button>
            </span>
          )}
        </div>
      ) : null}
      {permissions.isHost ? (
        <label className="flex items-center gap-2 text-muted-foreground">
          Facilitator
          <select
            value={workspace.facilitatorUserId ?? ""}
            onChange={(event) => void mutate({ type: "facilitate.setFacilitator", userId: event.target.value || null })}
            className="min-w-0 flex-1 rounded-md border bg-background px-2 py-1 text-foreground outline-none focus-visible:ring-2 focus-visible:ring-brand-500/40"
          >
            <option value="">The host</option>
            {people
              .filter((person) => person.role !== "guest")
              .map((person) => (
                <option key={person.actorId} value={person.actorId}>
                  {person.name}
                </option>
              ))}
          </select>
        </label>
      ) : null}
    </div>
  );
}
