"use client";

/**
 * The workspace provider — the client half of the Live Room protocol.
 *
 * Holds the workspace snapshot, streams every other participant's accepted
 * ops over SSE, applies them idempotently, and sends mutations through the
 * op engine. Optimistic local updates with authoritative reconciliation:
 * the server result (row state, versions) is merged back on ack, and note
 * conflicts (someone else edited the same block first) converge to the
 * server's version with a notice instead of silently losing text.
 *
 * Works identically before, during and after the live video session — the
 * same provider drives the meeting page and the live room panel.
 */

import * as React from "react";
import type {
  PollDTO,
  TimerState,
  WorkspaceOpEvent,
  WorkspaceOpInput,
  WorkspacePresenceEvent,
  WorkspaceState,
} from "@/lib/workspace/protocol";

export type ConnectionStatus = "connecting" | "live" | "reconnecting" | "offline";

interface WorkspaceContextValue {
  state: WorkspaceState;
  status: ConnectionStatus;
  /** Sends an op; returns the engine outcome (ok + result or error). */
  mutate: (op: WorkspaceOpInput) => Promise<
    | { ok: true; result: Record<string, unknown> }
    | { ok: false; code: string; message: string; result?: Record<string, unknown> }
  >;
  /** Refreshes the whole snapshot (reconnect, manual refresh). */
  refresh: () => Promise<void>;
  /** Notable notice for the room (conflicts, rejections). */
  notice: string | null;
  setNotice: (notice: string | null) => void;
  /** Live remote cursors (canvas presence), keyed by actorId. */
  cursors: Map<
    string,
    { name: string; x: number; y: number; scrollX?: number; scrollY?: number; zoom?: number; at: number }
  >;
  /** Registers a canvas element listener (the board applies element ops). */
  onCanvasEvent: (handler: (event: WorkspaceOpEvent) => void) => () => void;
  /** Registers a canvas focus listener ("bring everyone to frame"). */
  onCanvasFocus: (handler: (frameId: string) => void) => () => void;
  /** Publishes an ephemeral cursor (throttled to ~8/s). */
  sendCursor: (payload: { x: number; y: number; scrollX?: number; scrollY?: number; zoom?: number }) => void;
}

const WorkspaceContext = React.createContext<WorkspaceContextValue | null>(null);

export function useWorkspace(): WorkspaceContextValue {
  const context = React.useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace must be used inside MeetingWorkspaceProvider");
  return context;
}

/** Listener registries shared between the provider and the event applier. */
interface Registries {
  canvasHandlers: Set<(event: WorkspaceOpEvent) => void>;
  focusHandlers: Set<(frameId: string) => void>;
}

export function MeetingWorkspaceProvider({
  meetingId,
  initial,
  children,
}: {
  meetingId: string;
  initial: WorkspaceState | null;
  children: React.ReactNode;
}) {
  const [state, setState] = React.useState<WorkspaceState | null>(initial);
  const [status, setStatus] = React.useState<ConnectionStatus>("connecting");
  const [notice, setNotice] = React.useState<string | null>(null);
  const [cursors, setCursors] = React.useState(
    () => new Map<string, { name: string; x: number; y: number; scrollX?: number; scrollY?: number; zoom?: number; at: number }>(),
  );

  const stateRef = React.useRef(state);
  stateRef.current = state;

  const registriesRef = React.useRef<Registries>({
    canvasHandlers: new Set(),
    focusHandlers: new Set(),
  });
  const lastSeqRef = React.useRef(0);

  const refresh = React.useCallback(async () => {
    try {
      const response = await fetch(`/api/meetings/${meetingId}/workspace`, { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as { ok: boolean; state: WorkspaceState };
      if (data.ok) setState(data.state);
    } catch {
      // Offline — the next reconnect retries.
    }
  }, [meetingId]);

  // Initial snapshot for client-mounted usage (the live room).
  React.useEffect(() => {
    if (!stateRef.current) void refresh();
  }, [refresh]);

  // ----- SSE stream ---------------------------------------------------------

  React.useEffect(() => {
    let source: EventSource | null = null;
    let closed = false;
    let retryTimer: number | null = null;

    function connect() {
      if (closed) return;
      source = new EventSource(`/api/meetings/${meetingId}/workspace/events`);
      source.onopen = () => setStatus("live");
      source.onerror = () => {
        setStatus("reconnecting");
        // EventSource retries by itself; a manual resync covers gaps.
        if (retryTimer) window.clearTimeout(retryTimer);
        retryTimer = window.setTimeout(() => void refresh(), 1500);
      };
      source.onmessage = (message) => {
        try {
          const event = JSON.parse(message.data) as WorkspaceOpEvent | WorkspacePresenceEvent;
          if (event.seq > lastSeqRef.current + 1 && lastSeqRef.current > 0) {
            void refresh(); // gap — resync once
          }
          lastSeqRef.current = event.seq;
          if (event.kind === "presence") {
            if (event.presence.type === "cursor") {
              setCursors((current) => {
                const next = new Map(current);
                next.set(event.actorId, {
                  name: event.actorName,
                  x: event.presence.x ?? 0,
                  y: event.presence.y ?? 0,
                  scrollX: event.presence.scrollX,
                  scrollY: event.presence.scrollY,
                  zoom: event.presence.zoom,
                  at: Date.now(),
                });
                return next;
              });
            }
            return;
          }
          applyWorkspaceEvent(setState, registriesRef.current, stateRef, event);
        } catch {
          // Malformed event — the periodic reconcile heals.
        }
      };
    }

    connect();
    const reconcile = window.setInterval(() => void refresh(), 45_000);
    return () => {
      closed = true;
      if (retryTimer) window.clearTimeout(retryTimer);
      window.clearInterval(reconcile);
      source?.close();
    };
  }, [meetingId, refresh]);

  // Sweep stale cursors.
  React.useEffect(() => {
    const sweep = window.setInterval(() => {
      setCursors((current) => {
        if (current.size === 0) return current;
        const now = Date.now();
        let changed = false;
        const next = new Map(current);
        for (const [key, cursor] of next) {
          if (now - cursor.at > 12_000) {
            next.delete(key);
            changed = true;
          }
        }
        return changed ? next : current;
      });
    }, 5000);
    return () => window.clearInterval(sweep);
  }, []);

  // ----- mutations ------------------------------------------------------------

  const mutate = React.useCallback(
    async (op: WorkspaceOpInput) => {
      const response = await fetch(`/api/meetings/${meetingId}/workspace/ops`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(op),
      }).catch(() => null);
      if (!response) {
        return { ok: false as const, code: "network", message: "You appear to be offline — the change wasn't sent." };
      }
      const data = (await response.json().catch(() => null)) as
        | { ok: true; result: Record<string, unknown> }
        | { ok: false; code: string; message: string; result?: Record<string, unknown> }
        | null;
      if (!data) return { ok: false as const, code: "network", message: "The server response wasn't understood." };
      if (!data.ok) return data;
      // Authoritative ack — apply locally exactly like a remote event.
      applyWorkspaceEvent(setState, registriesRef.current, stateRef, {
        seq: 0,
        ts: Date.now(),
        kind: "op",
        actorId: stateRef.current?.permissions.actorId ?? "me",
        actorName: stateRef.current?.permissions.actorName ?? "You",
        opType: op.type,
        op: op as never,
        result: data.result,
      });
      return data;
    },
    [meetingId],
  );

  const onCanvasEvent = React.useCallback((handler: (event: WorkspaceOpEvent) => void) => {
    registriesRef.current.canvasHandlers.add(handler);
    return () => {
      registriesRef.current.canvasHandlers.delete(handler);
    };
  }, []);

  const onCanvasFocus = React.useCallback((handler: (frameId: string) => void) => {
    registriesRef.current.focusHandlers.add(handler);
    return () => {
      registriesRef.current.focusHandlers.delete(handler);
    };
  }, []);

  const lastCursorSent = React.useRef(0);
  const sendCursor = React.useCallback(
    (payload: { x: number; y: number; scrollX?: number; scrollY?: number; zoom?: number }) => {
      const now = Date.now();
      if (now - lastCursorSent.current < 120) return;
      lastCursorSent.current = now;
      void fetch(`/api/meetings/${meetingId}/workspace/cursor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
    },
    [meetingId],
  );

  if (!state) {
    return (
      <div className="flex h-40 items-center justify-center text-sm text-muted-foreground">
        Loading meeting workspace…
      </div>
    );
  }

  return (
    <WorkspaceContext.Provider
      value={{ state, status, mutate, refresh, notice, setNotice, cursors, onCanvasEvent, onCanvasFocus, sendCursor }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

// ---------------------------------------------------------------------------
// Pure event applier — shared by the SSE stream and local op acks.
// ---------------------------------------------------------------------------

function applyWorkspaceEvent(
  setState: React.Dispatch<React.SetStateAction<WorkspaceState | null>>,
  registries: Registries,
  stateRef: { current: WorkspaceState | null },
  event: WorkspaceOpEvent,
): void {
  const result = (event.result ?? {}) as Record<string, unknown>;
  const withTimeline = (state: WorkspaceState): WorkspaceState => applyTimeline(state, event);

  switch (event.opType) {
    case "agenda.add":
    case "agenda.update": {
      const item = result.item as WorkspaceState["agenda"][number] | undefined;
      if (item) setState((current) => (current ? upsertById(withTimeline(current), "agenda", item) : current));
      break;
    }

    case "agenda.reorder": {
      const orderedIds = result.orderedIds as string[] | undefined;
      if (orderedIds) {
        setState((current) => {
          if (!current) return current;
          const order = new Map(orderedIds.map((id, index) => [id, index]));
          const agenda = [...current.agenda]
            .map((item) => ({ ...item, position: order.get(item.id) ?? item.position }))
            .sort((a, b) => a.position - b.position);
          return { ...current, agenda };
        });
      }
      break;
    }

    case "agenda.remove": {
      setState((current) => {
        if (!current) return current;
        const itemId = (event.op as { itemId: string }).itemId;
        const parked = Boolean(result.parked);
        const agenda = parked
          ? current.agenda.map((item) =>
              item.id === itemId ? { ...item, status: "parked" as const } : item,
            )
          : current.agenda.filter((item) => item.id !== itemId);
        return { ...current, agenda };
      });
      break;
    }

    case "notes.blockUpsert":
    case "notes.blockDelete": {
      const docVisibility = (event.op as { docVisibility: "shared" | "private" }).docVisibility;
      if (docVisibility !== "shared") return; // private notes are never broadcast
      setState((current) => {
        if (!current) return current;
        return updateNotes(current, "shared", (doc) => {
          if (event.opType === "notes.blockDelete") {
            const blockId = result.blockId as string;
            return { ...doc, blocks: doc.blocks.filter((block) => block.id !== blockId) };
          }
          const block = result.block as WorkspaceState["notes"]["shared"]["blocks"][number] | undefined;
          if (!block) return doc;
          return { ...doc, blocks: upsertBlocks(doc.blocks, block) };
        });
      });
      break;
    }

    case "notes.restore": {
      const docVisibility = (event.op as { docVisibility: "shared" | "private" }).docVisibility;
      const blocks = result.blocks as WorkspaceState["notes"]["shared"]["blocks"] | undefined;
      if (blocks) {
        setState((current) =>
          current
            ? updateNotes(current, docVisibility, (doc) => ({ ...doc, blocks }))
            : current,
        );
      }
      break;
    }

    case "canvas.apply":
    case "canvas.template":
    case "canvas.snapshot": {
      for (const handler of registries.canvasHandlers) handler(event);
      if (event.opType === "canvas.template") {
        setState((current) =>
          current
            ? {
                ...current,
                canvas: {
                  version: (result as { version?: number }).version ?? current.canvas.version + 1,
                  templateId: (result as { templateId?: string }).templateId ?? current.canvas.templateId,
                },
              }
            : current,
        );
      }
      break;
    }

    case "decision.propose":
    case "decision.update":
    case "decision.approve": {
      const decision = result.decision as WorkspaceState["decisions"][number] | undefined;
      if (decision) setState((current) => (current ? upsertById(withTimeline(current), "decisions", decision) : current));
      break;
    }

    case "action.create":
    case "action.update":
    case "action.event": {
      const action = result.action as WorkspaceState["actions"][number] | undefined;
      if (action) setState((current) => (current ? upsertById(withTimeline(current), "actions", action) : current));
      break;
    }

    case "poll.create":
    case "poll.vote":
    case "poll.close": {
      const poll = result.poll as PollDTO | undefined;
      if (poll) {
        setState((current) => {
          if (!current) return current;
          // The broadcast's myVote is null by design; only my own vote
          // response carries the option I chose.
          const isMine = event.actorId === (stateRef.current?.permissions.actorId ?? "__");
          const withVote =
            isMine && event.opType === "poll.vote"
              ? { ...poll, myVoteOptionId: (result as { votedOptionId?: string }).votedOptionId ?? poll.myVoteOptionId }
              : poll;
          return upsertById(withTimeline(current), "polls", withVote);
        });
      }
      break;
    }

    case "question.ask": {
      const question = result.question as WorkspaceState["questions"][number] | undefined;
      if (question) setState((current) => (current ? upsertById(current, "questions", question) : current));
      break;
    }

    case "question.update": {
      setState((current) => {
        if (!current) return current;
        const questionId = (event.op as { questionId: string }).questionId;
        const status = (result as { status: string }).status;
        return {
          ...current,
          questions: current.questions.map((question) =>
            question.id === questionId ? { ...question, status: status as typeof question.status } : question,
          ),
        };
      });
      break;
    }

    case "parking.add": {
      const item = result.item as WorkspaceState["parking"][number] | undefined;
      if (item) setState((current) => (current ? upsertById(withTimeline(current), "parking", item) : current));
      break;
    }

    case "parking.update": {
      setState((current) => {
        if (!current) return current;
        const itemId = (event.op as { itemId: string }).itemId;
        const status = result.status as WorkspaceState["parking"][number]["status"];
        return {
          ...current,
          parking: current.parking.map((item) =>
            item.id === itemId
              ? {
                  ...item,
                  status,
                  convertedKind: (result.convertedKind as string | null) ?? null,
                  convertedId: (result.convertedId as string | null) ?? null,
                }
              : item,
          ),
        };
      });
      break;
    }

    case "document.add":
    case "document.update": {
      const document = result.document as WorkspaceState["documents"][number] | undefined;
      if (document) setState((current) => (current ? upsertById(withTimeline(current), "documents", document) : current));
      break;
    }

    case "document.remove": {
      setState((current) => {
        if (!current) return current;
        const docId = (event.op as { docId: string }).docId;
        return { ...current, documents: current.documents.filter((doc) => doc.id !== docId) };
      });
      break;
    }

    case "document.annotate": {
      setState((current) => {
        if (!current) return current;
        const docId = (event.op as { docId: string }).docId;
        const annotationCount = (result as { annotationCount?: number }).annotationCount;
        if (annotationCount === undefined) return current;
        return {
          ...current,
          documents: current.documents.map((doc) => (doc.id === docId ? { ...doc, annotationCount } : doc)),
        };
      });
      break;
    }

    case "facilitate.timer": {
      setState((current) =>
        current
          ? {
              ...current,
              workspace: {
                ...current.workspace,
                timer: (result as { timer: TimerState | null }).timer ?? null,
              },
            }
          : current,
      );
      break;
    }

    case "facilitate.setActive": {
      setState((current) =>
        current
          ? {
              ...current,
              workspace: {
                ...current.workspace,
                activeAgendaItemId: (result as { activeAgendaItemId: string | null }).activeAgendaItemId ?? null,
              },
            }
          : current,
      );
      break;
    }

    case "facilitate.stage": {
      setState((current) =>
        current
          ? {
              ...current,
              workspace: {
                ...current.workspace,
                stage: (result as { stage: WorkspaceState["workspace"]["stage"] }).stage,
              },
            }
          : current,
      );
      break;
    }

    case "facilitate.canvasFocus": {
      const frameId = (result as { frameId?: string }).frameId;
      if (frameId) for (const handler of registries.focusHandlers) handler(frameId);
      break;
    }

    case "facilitate.setFacilitator": {
      setState((current) =>
        current
          ? {
              ...current,
              workspace: {
                ...current.workspace,
                facilitatorName: (result as { facilitatorName: string | null }).facilitatorName ?? null,
              },
            }
          : current,
      );
      break;
    }

    case "outcome.review":
    case "outcome.followUp": {
      const outcome = result.outcome as WorkspaceState["outcome"];
      if (outcome) setState((current) => (current ? { ...current, outcome } : current));
      break;
    }

    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

function upsertById<K extends "agenda" | "decisions" | "actions" | "polls" | "questions" | "parking" | "documents">(
  state: WorkspaceState,
  key: K,
  item: WorkspaceState[K][number],
): WorkspaceState {
  const list = state[key] as unknown as { id: string }[];
  const incoming = item as unknown as { id: string };
  const next = list.some((row) => row.id === incoming.id)
    ? list.map((row) => (row.id === incoming.id ? (item as unknown as { id: string }) : row))
    : [...list, item as unknown as { id: string }];
  const seen = new Set<string>();
  const unique = next.filter((row) => {
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  });
  return { ...state, [key]: unique } as WorkspaceState;
}

function updateNotes(
  state: WorkspaceState,
  visibility: "shared" | "private",
  updater: (doc: WorkspaceState["notes"]["shared"]) => WorkspaceState["notes"]["shared"],
): WorkspaceState {
  const doc = visibility === "shared" ? state.notes.shared : state.notes.private;
  if (!doc) return state;
  const updated = updater(doc);
  return visibility === "shared"
    ? { ...state, notes: { ...state.notes, shared: updated } }
    : { ...state, notes: { ...state.notes, private: updated } };
}

function upsertBlocks(
  blocks: WorkspaceState["notes"]["shared"]["blocks"],
  block: WorkspaceState["notes"]["shared"]["blocks"][number],
): WorkspaceState["notes"]["shared"]["blocks"] {
  const exists = blocks.some((existing) => existing.id === block.id);
  if (exists) {
    return blocks.map((existing) => (existing.id === block.id ? block : existing));
  }
  return [...blocks, block].sort((a, b) => a.position - b.position);
}

const TIMELINE_KIND_BY_OP: Record<string, string> = {
  "agenda.add": "agenda",
  "agenda.update": "agenda",
  "decision.propose": "decision",
  "decision.update": "decision",
  "decision.approve": "decision",
  "action.create": "action",
  "action.event": "action",
  "poll.create": "poll",
  "poll.close": "poll",
  "parking.add": "parking",
  "document.add": "document",
  "canvas.template": "canvas",
  "facilitate.timer": "timer",
  "facilitate.setActive": "agenda",
  "facilitate.stage": "stage",
  "outcome.review": "outcome",
  "outcome.followUp": "outcome",
};

function applyTimeline(state: WorkspaceState, event: WorkspaceOpEvent): WorkspaceState {
  const kind = TIMELINE_KIND_BY_OP[event.opType];
  if (!kind) return state;
  const text = timelineText(event);
  if (!text) return state;
  const entry = {
    id: `evt_${event.seq}_${event.opType}_${event.actorId}`,
    kind,
    actorName: event.actorName,
    text,
    createdAt: new Date(event.ts || Date.now()).toISOString(),
  };
  if (state.timeline.some((item) => item.id === entry.id)) return state;
  return { ...state, timeline: [entry, ...state.timeline].slice(0, 80) };
}

function timelineText(event: WorkspaceOpEvent): string | null {
  const result = (event.result ?? {}) as Record<string, unknown>;
  switch (event.opType) {
    case "decision.propose":
      return `proposed decision: ${(result.decision as { title?: string } | undefined)?.title ?? ""}`;
    case "decision.update":
    case "decision.approve":
      return (result.decision as { title?: string } | undefined)?.title ?? null;
    case "action.create":
      return `created action "${(result.action as { title?: string } | undefined)?.title ?? ""}"`;
    case "action.event": {
      const op = event.op as { kind?: string };
      return op.kind && op.kind !== "comment"
        ? `${op.kind} · ${(result.action as { title?: string } | undefined)?.title ?? ""}`
        : null;
    }
    case "poll.create":
      return `opened a poll: ${(result.poll as { question?: string } | undefined)?.question ?? ""}`;
    case "document.add":
      return `shared ${(result.document as { name?: string } | undefined)?.name ?? "a document"}`;
    default:
      return null;
  }
}
