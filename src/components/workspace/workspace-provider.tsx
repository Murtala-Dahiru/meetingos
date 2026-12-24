"use client";

/**
 * The workspace of one meeting, live. The same provider serves the meeting's
 * page and the room, before, during and after the call.
 *
 * Whenever the stream (re)opens, the whole workspace is loaded once and then
 * kept up to date from the stream. News that comes in during the load is held
 * back and applied on top, so nothing falls in between.
 */

import * as React from "react";
import Link from "next/link";
import { Lock, RefreshCw, WifiOff } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/ui/empty-state";
import { applyActivity, applyChange, applyWithdrawal, withCounts } from "@/lib/workspace/apply";
import type { WorkspaceOpEvent, WorkspaceOpInput, WorkspaceSseEvent, WorkspaceState } from "@/lib/workspace/protocol";

export type ConnectionStatus = "connecting" | "live" | "reconnecting";

export type MutateOutcome =
  | { ok: true; result: Record<string, unknown> }
  | { ok: false; code: string; message: string; result?: Record<string, unknown> };

export interface RemoteCursor {
  name: string;
  x: number;
  y: number;
  scrollX?: number;
  scrollY?: number;
  zoom?: number;
  at: number;
}

interface WorkspaceConnection {
  meetingId: string;
  state: WorkspaceState | null;
  /** Why there is nothing to show, once it is known. */
  problem: "no-access" | "offline" | null;
  status: ConnectionStatus;
  /** Sends a change. `quiet` leaves reporting a failure to the caller. */
  mutate: (op: WorkspaceOpInput, options?: { quiet?: boolean }) => Promise<MutateOutcome>;
  refresh: () => Promise<void>;
  /** Something the person should know, such as a refused change. */
  notice: string | null;
  setNotice: (notice: string | null) => void;
  cursors: Map<string, RemoteCursor>;
  /** Whiteboard changes, and "reload" when the board must be read again. */
  onCanvasEvent: (handler: (event: WorkspaceOpEvent | "reload") => void) => () => void;
  onCanvasFocus: (handler: (frameId: string) => void) => () => void;
  sendCursor: (payload: Omit<RemoteCursor, "name" | "at">) => void;
}

const WorkspaceContext = React.createContext<WorkspaceConnection | null>(null);

/** For places that also work while the workspace is loading or closed. */
export function useWorkspaceConnection(): WorkspaceConnection {
  const context = React.useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspace needs a MeetingWorkspaceProvider");
  return context;
}

/** For everything inside a WorkspaceGate. */
export function useWorkspace(): WorkspaceConnection & { state: WorkspaceState } {
  const context = useWorkspaceConnection();
  if (!context.state) throw new Error("useWorkspace needs a WorkspaceGate");
  return context as WorkspaceConnection & { state: WorkspaceState };
}

const RETRY_MS = [1000, 2000, 5000, 10_000, 20_000];
const CURSOR_MS = 10_000;

function applyEvent(state: WorkspaceState, event: WorkspaceSseEvent): WorkspaceState {
  if (event.kind === "op") return applyChange(state, event.opType, event.result);
  if (event.kind === "withdraw") return applyWithdrawal(state, event);
  if (event.kind === "activity") return applyActivity(state, event);
  return state;
}

export function MeetingWorkspaceProvider({ meetingId, children }: { meetingId: string; children: React.ReactNode }) {
  const [state, setState] = React.useState<WorkspaceState | null>(null);
  const [problem, setProblem] = React.useState<WorkspaceConnection["problem"]>(null);
  const [status, setStatus] = React.useState<ConnectionStatus>("connecting");
  const [notice, setNotice] = React.useState<string | null>(null);
  const [cursors, setCursors] = React.useState(() => new Map<string, RemoteCursor>());

  const canvasHandlers = React.useRef(new Set<(event: WorkspaceOpEvent | "reload") => void>());
  const focusHandlers = React.useRef(new Set<(frameId: string) => void>());
  const meRef = React.useRef<string | null>(null);
  /** News that arrived while the workspace was being loaded. */
  const heldRef = React.useRef<WorkspaceSseEvent[] | null>(null);
  const loadRef = React.useRef(0);

  const receive = React.useCallback((event: WorkspaceSseEvent) => {
    heldRef.current?.push(event);
    setState((current) => (current ? applyEvent(current, event) : current));
  }, []);

  const load = React.useCallback(async (): Promise<"ok" | "denied" | "failed"> => {
    const run = ++loadRef.current;
    heldRef.current ??= [];
    const response = await fetch(`/api/meetings/${meetingId}/workspace`, { cache: "no-store" }).catch(() => null);
    const data = (await response?.json().catch(() => null)) as { ok: boolean; state: WorkspaceState } | null;
    if (run !== loadRef.current) return "ok"; // A later load is on its way.
    const held = heldRef.current ?? [];
    heldRef.current = null;
    if (response && [403, 404].includes(response.status)) {
      setState(null);
      setProblem("no-access");
      return "denied";
    }
    if (!data?.ok) {
      setProblem("offline");
      return "failed";
    }
    meRef.current = data.state.permissions.actorId;
    setProblem(null);
    setState(held.reduce(applyEvent, data.state));
    return "ok";
  }, [meetingId]);

  React.useEffect(() => {
    let closed = false;
    let source: EventSource | null = null;
    let timer: number | null = null;
    let attempt = 0;
    let opened = false;

    const retry = () => {
      if (closed || timer) return;
      timer = window.setTimeout(() => {
        timer = null;
        connect();
      }, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]);
    };
    const loadOrRetry = async () => {
      const outcome = await load();
      if (closed) return;
      if (outcome === "ok") attempt = 0;
      else {
        source?.close();
        // Someone let in later gets in without reloading the page.
        retry();
      }
    };
    const connect = () => {
      if (closed) return;
      source = new EventSource(`/api/meetings/${meetingId}/workspace/events`);
      source.onopen = () => {
        setStatus("live");
        void loadOrRetry();
        if (opened) for (const handler of canvasHandlers.current) handler("reload");
        opened = true;
      };
      source.onerror = () => {
        setStatus("reconnecting");
        if (source?.readyState !== EventSource.CLOSED) return; // It retries by itself.
        // Refused, not broken: loading says whether access is gone.
        void loadOrRetry().then(() => source?.readyState === EventSource.CLOSED && retry());
      };
      source.onmessage = (message) => {
        const event = JSON.parse(message.data as string) as WorkspaceSseEvent;
        if (event.kind === "presence") {
          if (event.actorId === meRef.current) return;
          const { x = 0, y = 0, scrollX, scrollY, zoom } = event.presence;
          setCursors((current) => new Map(current).set(event.actorId, { name: event.actorName, x, y, scrollX, scrollY, zoom, at: Date.now() }));
          return;
        }
        if (event.kind === "access") return void load();
        if (event.kind === "op") {
          if (event.opType.startsWith("canvas.")) for (const handler of canvasHandlers.current) handler(event);
          if (event.opType === "facilitate.canvasFocus") {
            for (const handler of focusHandlers.current) handler((event.result as { frameId: string }).frameId);
          }
        }
        receive(event);
      };
    };
    connect();
    return () => {
      closed = true;
      if (timer) window.clearTimeout(timer);
      source?.close();
    };
  }, [load, meetingId, receive]);

  React.useEffect(() => {
    const sweep = window.setInterval(() => {
      setCursors((current) => {
        const fresh = [...current].filter(([, cursor]) => Date.now() - cursor.at < CURSOR_MS);
        return fresh.length === current.size ? current : new Map(fresh);
      });
    }, 3000);
    return () => window.clearInterval(sweep);
  }, []);

  const mutate = React.useCallback<WorkspaceConnection["mutate"]>(
    async (op, options) => {
      const response = await fetch(`/api/meetings/${meetingId}/workspace/ops`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(op),
        // A last save when the page is closed still goes out.
        keepalive: op.type === "notes.blockUpsert",
      }).catch(() => null);
      const outcome = ((await response?.json().catch(() => null)) as MutateOutcome | null) ?? {
        ok: false as const,
        code: "network",
        message: "You seem to be offline. The change wasn't saved.",
      };
      if (outcome.ok) {
        const answer = { kind: "op", opType: op.type, result: outcome.result } as WorkspaceOpEvent;
        receive(answer);
      } else if (!options?.quiet) {
        setNotice(outcome.message);
      }
      return outcome;
    },
    [meetingId, receive],
  );

  const onCanvasEvent = React.useCallback<WorkspaceConnection["onCanvasEvent"]>((handler) => {
    const handlers = canvasHandlers.current;
    handlers.add(handler);
    return () => void handlers.delete(handler);
  }, []);
  const onCanvasFocus = React.useCallback<WorkspaceConnection["onCanvasFocus"]>((handler) => {
    const handlers = focusHandlers.current;
    handlers.add(handler);
    return () => void handlers.delete(handler);
  }, []);
  const sendCursor = React.useCallback<WorkspaceConnection["sendCursor"]>(
    (payload) => {
      void fetch(`/api/meetings/${meetingId}/workspace/cursor`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      }).catch(() => undefined);
    },
    [meetingId],
  );

  const refresh = React.useCallback(async () => void (await load()), [load]);
  const counted = React.useMemo(() => (state ? withCounts(state) : null), [state]);
  const value = React.useMemo(
    () => ({ meetingId, state: counted, problem, status, mutate, refresh, notice, setNotice, cursors, onCanvasEvent, onCanvasFocus, sendCursor }),
    [meetingId, counted, problem, status, mutate, refresh, notice, cursors, onCanvasEvent, onCanvasFocus, sendCursor],
  );
  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
}

/** Shows its children once the workspace is there, and why not otherwise. */
export function WorkspaceGate({ children }: { children: React.ReactNode }) {
  const { state, problem, refresh } = useWorkspaceConnection();
  if (state) return children;
  if (problem === "no-access") {
    return (
      <EmptyState
        className="m-auto py-10"
        icon={Lock}
        title="You don't have access to this workspace"
        description="It opens for people who were invited or who are in the meeting."
        actions={
          <Link href="/meetings" className={buttonVariants({ variant: "outline", size: "sm" })}>
            Back to Meetings
          </Link>
        }
      />
    );
  }
  if (problem === "offline") {
    return (
      <EmptyState
        className="m-auto py-10"
        icon={WifiOff}
        title="The workspace couldn't be loaded"
        description="It tries again by itself. Your meeting isn't affected."
        actions={
          <Button variant="outline" size="sm" onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" /> Try now
          </Button>
        }
      />
    );
  }
  return (
    <div role="status" aria-label="Loading the workspace" className="flex min-h-0 flex-1">
      <div className="hidden w-48 shrink-0 space-y-2.5 border-r px-3 py-4 lg:block">
        {[60, 72, 52, 80, 64, 70, 56].map((width) => (
          <div key={width} className="flex h-6 items-center gap-2.5">
            <Skeleton className="size-4" />
            <Skeleton className="h-3" style={{ width: `${width}%` }} />
          </div>
        ))}
      </div>
      <div className="min-w-0 flex-1 space-y-6 px-5 py-5">
        <Skeleton className="h-4 w-28" />
        {[46, 34, 40, 30].map((width) => (
          <div key={width} className="space-y-2">
            <Skeleton className="h-4" style={{ width: `${width}%` }} />
            <Skeleton className="h-3 w-32" />
          </div>
        ))}
      </div>
    </div>
  );
}
