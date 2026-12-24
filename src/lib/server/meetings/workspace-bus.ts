import type { WorkspaceSseEvent } from "@/lib/workspace/protocol";

/**
 * Live delivery of workspace changes to everyone who has the meeting open.
 *
 * The database holds the state; this only carries news of it. A browser that
 * (re)connects loads the workspace once and then follows the stream, so
 * nothing is replayed. It lives in one server process: running several needs
 * a shared channel (Postgres LISTEN/NOTIFY or Redis) behind these functions.
 */

type Unsequenced<T> = T extends unknown ? Omit<T, "seq" | "ts"> : never;
export type WorkspacePublishableEvent = Unsequenced<WorkspaceSseEvent>;

export interface WorkspaceConnection {
  actorId: string;
  deliver: (event: WorkspaceSseEvent) => void;
  /** Checks the viewer's rights again; closes the stream if they are gone. */
  recheck: () => void;
  close: () => void;
}

interface Bus {
  seq: number;
  connections: Set<WorkspaceConnection>;
}

// Parked on the global scope so it survives module reloads in development.
const KEY = Symbol.for("meetingos.workspace-connections");
const scope = globalThis as { [key: symbol]: Map<string, Bus> | undefined };
const buses = (scope[KEY] ??= new Map<string, Bus>());

export function publishWorkspaceEvent(meetingRecordId: string, event: WorkspacePublishableEvent): void {
  const bus = buses.get(meetingRecordId);
  if (!bus) return;
  const full = { ...event, seq: ++bus.seq, ts: Date.now() } as WorkspaceSseEvent;
  for (const connection of [...bus.connections]) {
    try {
      connection.deliver(full);
    } catch {
      // One broken connection must not keep the news from the others.
    }
  }
}

export function connectToWorkspace(meetingRecordId: string, connection: WorkspaceConnection): () => void {
  let bus = buses.get(meetingRecordId);
  if (!bus) buses.set(meetingRecordId, (bus = { seq: 0, connections: new Set() }));
  const joined = bus;
  joined.connections.add(connection);
  return () => {
    joined.connections.delete(connection);
    if (joined.connections.size === 0 && buses.get(meetingRecordId) === joined) buses.delete(meetingRecordId);
  };
}

/** Closes every open workspace of someone who was removed. */
export function disconnectActor(meetingRecordId: string, actorId: string): void {
  for (const connection of [...(buses.get(meetingRecordId)?.connections ?? [])]) {
    if (connection.actorId === actorId) connection.close();
  }
}

/** Rights in this meeting changed: every open stream looks again. */
export function recheckWorkspaceAccess(meetingRecordId: string): void {
  for (const connection of [...(buses.get(meetingRecordId)?.connections ?? [])]) connection.recheck();
}
