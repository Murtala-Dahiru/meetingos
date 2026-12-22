"use client";

/**
 * The live agenda — the meeting's shared run sheet.
 *
 * Everything on the agenda is collaborative in real time: anyone with edit
 * rights can add, edit, reorder and complete items, and everyone sees the
 * same active topic, presenter and countdown. Facilitators steer the flow
 * (start topic, next, park), with a shared timer and the parking lot one
 * keystroke away.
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
  Square,
  Timer as TimerIcon,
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
  const [adding, setAdding] = React.useState(false);
  const [title, setTitle] = React.useState("");

  async function addItem() {
    const trimmed = title.trim();
    if (!trimmed) return;
    setTitle("");
    setAdding(false);
    await mutate({ type: "agenda.add", title: trimmed });
  }

  const activeItem = agenda.find((item) => item.id === workspace.activeAgendaItemId) ?? null;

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
            className="shrink-0 rounded-md bg-brand-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-500"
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
                canFacilitate={permissions.isFacilitator}
                isActive={item.id === workspace.activeAgendaItemId}
                onOp={(op) => void mutate(op)}
                activeTimerKind={activeItem?.id === item.id}
              />
            ))}
          </ol>
        )}
      </div>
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
  activeTimerKind,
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
  activeTimerKind: boolean;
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

  React.useEffect(() => setDraft(item), [item]);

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
          ? "border-l-2 border-brand-500 bg-brand-50/50 px-3 py-2.5"
          : "border-l-2 border-transparent px-3 py-2.5"
      }
    >
      <div className="flex items-start gap-2">
        <span className="mt-0.5 w-4 shrink-0 text-right text-[11px] font-medium tabular-nums text-muted-foreground">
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
              onClick={() => canEdit && setEditing(true)}
              className={`block w-full text-left text-sm font-medium leading-snug ${
                item.status === "done" ? "text-muted-foreground line-through" : ""
              } ${canEdit ? "hover:underline decoration-dotted" : "cursor-default"}`}
            >
              {item.title}
            </button>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <Chip tone={STATUS_TONE[item.status]}>{item.status}</Chip>
            {item.presenterName ? <span>· {item.presenterName}</span> : null}
            {item.timeAllocationMin ? (
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3" aria-hidden="true" />
                {item.timeAllocationMin}m
              </span>
            ) : null}
            {item.priority === "high" ? <Chip tone="red">high</Chip> : null}
            {item.decisionCount > 0 ? <Chip tone="green">{item.decisionCount} decision{item.decisionCount > 1 ? "s" : ""}</Chip> : null}
            {item.actionCount > 0 ? <Chip tone="sky">{item.actionCount} action{item.actionCount > 1 ? "s" : ""}</Chip> : null}
            {item.documentCount > 0 ? <span>· {item.documentCount} doc{item.documentCount > 1 ? "s" : ""}</span> : null}
          </div>

          {item.description && !compact ? (
            <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
              {item.description}
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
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
                <Square className="size-3" aria-hidden="true" />
              </IconButton>
            </>
          ) : null}
        </div>
      </div>

      {canFacilitate && !isActive ? (
        <button
          type="button"
          onClick={() => onOp({ type: "facilitate.setActive", agendaItemId: item.id })}
          className="mt-1.5 ml-6 rounded-md px-2 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50"
        >
          Start this topic
        </button>
      ) : null}
      {isActive && activeTimerKind ? (
        <p className="mt-1 ml-6 text-[11px] font-medium text-brand-700">Discussing now — capture decisions and actions on this topic.</p>
      ) : null}
    </li>
  );

}

function SharedTimer() {
  const { state, mutate } = useWorkspace();
  const timer = state.workspace.timer;
  const [now, setNow] = React.useState(Date.now());
  const canFacilitate = state.permissions.isFacilitator;

  React.useEffect(() => {
    if (!timer?.running) return;
    const interval = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(interval);
  }, [timer?.running]);

  if (!timer) return null;
  const remaining =
    timer.durationMs === null
      ? null
      : timer.running
        ? timer.durationMs - (now - (timer.startedAtMs ?? now))
        : timer.remainingMs;
  const overtime = remaining !== null && remaining < 0;

  return (
    <div
      className={`flex items-center gap-2 border-b px-3 py-2 ${overtime ? "bg-rose-50" : "bg-slate-50"}`}
    >
      <TimerIcon className={`size-4 ${overtime ? "text-rose-500" : "text-brand-600"}`} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">
          {timer.kind === "agenda" ? "Topic timer" : timer.kind === "break" ? "Break" : "Meeting timer"}
        </p>
        <p className={`font-mono text-lg font-semibold tabular-nums leading-none ${overtime ? "text-rose-600" : ""}`}>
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

/** Facilitator timer launcher — used by the facilitation controls. */
export function TimerLauncher() {
  const { state, mutate } = useWorkspace();
  const [minutes, setMinutes] = React.useState(10);
  const activeItemId = state.workspace.activeAgendaItemId;
  const activeItem = state.agenda.find((item) => item.id === activeItemId);

  return (
    <div className="flex items-center gap-2 rounded-lg border bg-slate-50 px-2.5 py-2">
      <Clock className="size-4 shrink-0 text-brand-600" aria-hidden="true" />
      <MiniInput
        type="number"
        min={1}
        max={120}
        value={minutes}
        onChange={(event) => setMinutes(Math.max(1, Math.min(120, Number(event.target.value) || 1)))}
        className="w-16 text-center"
        aria-label="Minutes"
      />
      <span className="text-xs text-muted-foreground">min</span>
      <button
        type="button"
        onClick={() =>
          void mutate({
            type: "facilitate.timer",
            action: "start",
            kind: "agenda",
            durationMs: minutes * 60_000,
            agendaItemId: activeItem?.id ?? null,
          })
        }
        className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-500"
      >
        {activeItem ? `Time “${activeItem.title.slice(0, 18)}${activeItem.title.length > 18 ? "…" : ""}”` : "Start timer"}
      </button>
    </div>
  );
}
