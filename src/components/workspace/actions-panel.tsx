"use client";

/**
 * Actions & commitments — where confirmed outcomes become trackable work.
 *
 * The lifecycle is explicit: proposed → assigned → accepted → completed
 * (with blocked/reopened states), every transition attributed. Assistant
 * suggestions stay proposals until a human accepts them. Filters surface
 * what matters in the room: mine, overdue, unowned, completed.
 */

import * as React from "react";
import {
  Ban,
  CalendarClock,
  CheckCheck,
  ChevronDown,
  ListTodo,
  MessageSquare,
  PlayCircle,
  Plus,
  RotateCcw,
  UserCheck,
} from "lucide-react";
import {
  ACTION_STATUS_TONE,
  Chip,
  EmptyHint,
  IconButton,
  MiniInput,
  MiniTextarea,
  PRIORITY_TONE,
  PanelHeader,
} from "@/components/workspace/panel-primitives";
import { useWorkspace } from "@/components/workspace/workspace-provider";
import type { ActionDTO } from "@/lib/workspace/protocol";

type Filter = "all" | "mine" | "overdue" | "open" | "completed";

export function ActionsPanel() {
  const { state } = useWorkspace();
  const { actions, permissions } = state;
  const [filter, setFilter] = React.useState<Filter>("all");
  const [creating, setCreating] = React.useState(false);

  const mine = (action: ActionDTO) =>
    action.ownerId === permissions.actorId || action.ownerName === permissions.actorName;
  const now = Date.now();
  const filtered = actions.filter((action) => {
    switch (filter) {
      case "mine":
        return mine(action) && action.status !== "completed";
      case "overdue":
        return action.status !== "completed" && action.dueAt !== null && new Date(action.dueAt).getTime() < now;
      case "open":
        return action.status === "proposed" || action.status === "assigned";
      case "completed":
        return action.status === "completed";
      default:
        return true;
    }
  });

  const overdueCount = actions.filter(
    (action) => action.status !== "completed" && action.dueAt !== null && new Date(action.dueAt).getTime() < now,
  ).length;
  const mineCount = actions.filter((action) => mine(action) && action.status !== "completed").length;
  const unownedCount = actions.filter((action) => !action.ownerName && action.status !== "completed").length;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PanelHeader
        icon={<ListTodo className="size-4 text-brand-600" aria-hidden="true" />}
        title="Actions"
        count={actions.length}
        actions={
          permissions.canCreateActions ? (
            <IconButton label="Create action" tone="brand" onClick={() => setCreating((open) => !open)}>
              <Plus className="size-4" aria-hidden="true" />
            </IconButton>
          ) : null
        }
      />

      <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5">
        {(
          [
            ["all", `All (${actions.length})`],
            ["mine", `Mine (${mineCount})`],
            ["open", "Unconfirmed"],
            ["overdue", overdueCount > 0 ? `Overdue (${overdueCount})` : "Overdue"],
            ["completed", "Completed"],
          ] as [Filter, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
              filter === id ? "bg-brand-600 text-white" : "bg-muted text-muted-foreground hover:bg-muted/70"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {unownedCount > 0 && permissions.isFacilitator ? (
        <p className="border-b bg-amber-50/70 px-3 py-1.5 text-[11px] text-amber-800">
          {unownedCount} action{unownedCount > 1 ? "s" : ""} without an owner — assign before the meeting ends.
        </p>
      ) : null}

      {creating ? <CreateActionForm onDone={() => setCreating(false)} /> : null}

      <div className="min-h-0 flex-1 overflow-y-auto">
        {filtered.length === 0 ? (
          <EmptyHint icon={<ListTodo className="size-7" aria-hidden="true" />}>
            {filter === "mine" ? "Nothing assigned to you — enjoy the calm." : "No actions here yet. Capture commitments as they're made."}
          </EmptyHint>
        ) : (
          <ul className="divide-y">
            {filtered.map((action) => (
              <ActionRow key={action.id} action={action} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function ActionRow({ action }: { action: ActionDTO }) {
  const { state, mutate } = useWorkspace();
  const { permissions } = state;
  const [expanded, setExpanded] = React.useState(false);
  const [comment, setComment] = React.useState("");

  const isOwner = action.ownerId === permissions.actorId || action.ownerName === permissions.actorName;
  const canAct = isOwner || permissions.canManageActions;
  const overdue =
    action.status !== "completed" && action.dueAt !== null && new Date(action.dueAt).getTime() < Date.now();
  const done = action.status === "completed";

  return (
    <li className={`px-3 py-2.5 ${done ? "opacity-75" : ""}`}>
      <button type="button" onClick={() => setExpanded((open) => !open)} className="flex w-full items-start gap-2 text-left">
        <CheckCheck className={`mt-0.5 size-4 shrink-0 ${done ? "text-emerald-600" : "text-muted-foreground/60"}`} aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className={`text-sm font-medium leading-snug ${done ? "line-through" : ""}`}>{action.title}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <Chip tone={ACTION_STATUS_TONE[action.status] ?? "neutral"}>{action.status}</Chip>
            <Chip tone={PRIORITY_TONE[action.priority] ?? "neutral"}>{action.priority}</Chip>
            {action.ownerName ? <span>· {action.ownerName}</span> : <Chip tone="amber">no owner</Chip>}
            {action.dueAt ? (
              <span className={overdue ? "font-semibold text-rose-600" : ""}>
                · due {new Date(action.dueAt).toLocaleDateString([], { month: "short", day: "numeric" })}
                {overdue ? " (overdue)" : ""}
              </span>
            ) : null}
            {action.source === "assistant" ? <Chip tone="violet">assistant proposal</Chip> : null}
            {action.visibility === "internal" ? <Chip tone="violet">internal</Chip> : null}
          </div>
        </div>
        <ChevronDown className={`mt-1 size-4 shrink-0 text-muted-foreground transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>

      {expanded ? (
        <div className="mt-2 space-y-2 pl-6 text-xs">
          {action.description ? (
            <p className="whitespace-pre-wrap leading-relaxed text-foreground/90">{action.description}</p>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5">
            {!done && canAct && (action.status === "proposed" || action.status === "assigned") ? (
              <button
                type="button"
                onClick={() => void mutate({ type: "action.event", actionId: action.id, kind: "accept" })}
                className="inline-flex items-center gap-1 rounded-md bg-brand-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-brand-500"
              >
                <UserCheck className="size-3" aria-hidden="true" /> Accept
              </button>
            ) : null}
            {!done && canAct ? (
              <button
                type="button"
                onClick={() => void mutate({ type: "action.event", actionId: action.id, kind: "complete", text: comment.trim() })}
                className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
              >
                <CheckCheck className="size-3" aria-hidden="true" /> Mark complete
              </button>
            ) : null}
            {!done && isOwner && action.status !== "blocked" ? (
              <button
                type="button"
                onClick={() => void mutate({ type: "action.event", actionId: action.id, kind: "block", text: comment.trim() || "Blocked" })}
                className="inline-flex items-center gap-1 rounded-md border border-rose-200 px-2 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-50"
              >
                <Ban className="size-3" aria-hidden="true" /> Blocked
              </button>
            ) : null}
            {!done && isOwner && action.status === "blocked" ? (
              <button
                type="button"
                onClick={() => void mutate({ type: "action.event", actionId: action.id, kind: "unblock" })}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
              >
                <PlayCircle className="size-3" aria-hidden="true" /> Unblock
              </button>
            ) : null}
            {done ? (
              <button
                type="button"
                onClick={() => void mutate({ type: "action.event", actionId: action.id, kind: "reopen" })}
                className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
              >
                <RotateCcw className="size-3" aria-hidden="true" /> Reopen
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            <MiniInput
              value={comment}
              onChange={(event) => setComment(event.target.value)}
              placeholder="Progress note or comment…"
              maxLength={1000}
              onKeyDown={(event) => {
                if (event.key === "Enter" && comment.trim()) {
                  void mutate({ type: "action.event", actionId: action.id, kind: "comment", text: comment.trim() });
                  setComment("");
                }
              }}
            />
            <IconButton
              label="Add comment"
              onClick={() => {
                if (comment.trim()) {
                  void mutate({ type: "action.event", actionId: action.id, kind: "comment", text: comment.trim() });
                  setComment("");
                }
              }}
            >
              <MessageSquare className="size-4" aria-hidden="true" />
            </IconButton>
          </div>

          {action.events.length > 0 ? (
            <ul className="space-y-0.5 border-l-2 pl-2.5">
              {action.events.map((event) => (
                <li key={event.id} className="text-[11px] text-muted-foreground">
                  <span className="font-medium text-foreground">{event.actorName}</span> {event.kind.replace("-", " ")}
                  {event.text ? ` — ${event.text}` : ""}
                  <span> · {new Date(event.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <CalendarClock className="size-3" aria-hidden="true" />
            Created by {action.creatorName} · {new Date(action.createdAt).toLocaleDateString([], { month: "short", day: "numeric" })}
          </p>
        </div>
      ) : null}
    </li>
  );
}

function CreateActionForm({ onDone }: { onDone: () => void }) {
  const { state, mutate } = useWorkspace();
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [ownerName, setOwnerName] = React.useState("");
  const [ownerUserId, setOwnerUserId] = React.useState<string>("");
  const [dueDate, setDueDate] = React.useState("");
  const [priority, setPriority] = React.useState<"low" | "normal" | "high" | "urgent">("normal");
  const [agendaItemId, setAgendaItemId] = React.useState("");

  async function create() {
    const trimmed = title.trim();
    if (!trimmed) return;
    await mutate({
      type: "action.create",
      title: trimmed,
      description: description.trim(),
      ownerName: ownerName.trim(),
      ownerUserId: ownerUserId || null,
      dueAt: dueDate ? new Date(`${dueDate}T23:59:00`).toISOString() : null,
      priority,
      agendaItemId: agendaItemId || null,
    });
    onDone();
  }

  // Owners are members with a real identity (userId) — guests can own
  // actions too, keyed by their participant id.
  const ownerOptions = [
    { id: "", name: state.meeting.organizerName },
    ...state.participants.map((participant) => ({
      id: participant.userId ?? participant.participantId,
      name: participant.name,
    })),
  ];

  return (
    <div className="space-y-2 border-b bg-slate-50/60 px-3 py-3">
      <MiniInput
        autoFocus
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        placeholder="Action — “Draft the launch checklist”"
        maxLength={200}
      />
      <MiniTextarea
        rows={2}
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="Details (optional)"
        maxLength={2000}
      />
      <div className="grid grid-cols-2 gap-2">
        <select
          value={ownerUserId}
          onChange={(event) => {
            setOwnerUserId(event.target.value);
            const selected = ownerOptions.find((option) => option.id === event.target.value);
            setOwnerName(event.target.value === "" ? "" : (selected?.name ?? ""));
          }}
          className="rounded-md border bg-background px-2 py-1.5 text-sm outline-none"
          aria-label="Owner"
        >
          <option value="">Unassigned</option>
          {ownerOptions
            .filter((option, index, list) => list.findIndex((entry) => entry.name === option.name) === index)
            .map((option) => (
              <option key={`${option.id}_${option.name}`} value={option.id}>
                {option.name}
              </option>
            ))}
        </select>
        <MiniInput
          type="date"
          value={dueDate}
          onChange={(event) => setDueDate(event.target.value)}
          aria-label="Due date"
        />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <select
          value={priority}
          onChange={(event) => setPriority(event.target.value as typeof priority)}
          className="rounded-md border bg-background px-2 py-1.5 text-sm outline-none"
          aria-label="Priority"
        >
          <option value="low">Low</option>
          <option value="normal">Normal</option>
          <option value="high">High</option>
          <option value="urgent">Urgent</option>
        </select>
        <select
          value={agendaItemId}
          onChange={(event) => setAgendaItemId(event.target.value)}
          className="rounded-md border bg-background px-2 py-1.5 text-sm outline-none"
          aria-label="Link to agenda item"
        >
          <option value="">Link to agenda…</option>
          {state.agenda.map((item) => (
            <option key={item.id} value={item.id}>
              {item.title.slice(0, 40)}
            </option>
          ))}
        </select>
      </div>
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onDone} className="rounded-md px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted">
          Cancel
        </button>
        <button
          type="button"
          onClick={() => void create()}
          disabled={!title.trim()}
          className="rounded-md bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-500 disabled:opacity-50"
        >
          Create action
        </button>
      </div>
    </div>
  );
}
