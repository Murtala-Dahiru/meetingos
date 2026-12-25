import { listen, relay, type RelayMessage } from "@/lib/server/meetings/workspace-relay";
import type { WorkspaceSseEvent } from "@/lib/workspace/protocol";

/**
 * Live delivery of workspace changes to everyone who has the meeting open.
 *
 * The database holds the state; this only carries news of it. A browser that
 * (re)connects loads the workspace once and then follows the stream, so
 * nothing is replayed. It lives in one server process; workspace-relay.ts
 * carries the news to the others where there are several.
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
  stopListening: () => void;
}

// Parked on the global scope so it survives module reloads in development.
const KEY = Symbol.for("meetingos.workspace-connections");
const scope = globalThis as { [key: symbol]: Map<string, Bus> | undefined };
const buses = (scope[KEY] ??= new Map<string, Bus>());

/** Pointers move many times a second. Other instances get enough of it to follow. */
const POINTER_EVERY_MS = 300;
const pointerSent = new Map<string, number>();
function worthRelaying(meetingRecordId: string, event: WorkspacePublishableEvent): boolean {
  if (event.kind !== "presence") return true;
  const key = `${meetingRecordId}:${event.actorId}`;
  const now = Date.now();
  if (now - (pointerSent.get(key) ?? 0) < POINTER_EVERY_MS) return false;
  if (pointerSent.size > 2000) pointerSent.clear();
  pointerSent.set(key, now);
  return true;
}

export function publishWorkspaceEvent(meetingRecordId: string, event: WorkspacePublishableEvent): void {
  if (worthRelaying(meetingRecordId, event)) relay(meetingRecordId, { kind: "event", event });
  deliverHere(meetingRecordId, event);
}

function heard(meetingRecordId: string, message: RelayMessage<WorkspacePublishableEvent>): void {
  if (message.kind === "event") deliverHere(meetingRecordId, message.event);
  else if (message.kind === "gone") disconnectHere(meetingRecordId, message.actorId);
  else if (message.kind === "recheck") recheckHere(meetingRecordId);
  // Windows connect again by themselves, and load everything when they do.
  else for (const connection of [...(buses.get(meetingRecordId)?.connections ?? [])]) connection.close();
}

function deliverHere(meetingRecordId: string, event: WorkspacePublishableEvent): void {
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
  if (!bus) {
    buses.set(meetingRecordId, (bus = { seq: 0, connections: new Set(), stopListening: () => {} }));
    bus.stopListening = listen<WorkspacePublishableEvent>(
      meetingRecordId,
      (message) => heard(meetingRecordId, message),
      // "access" makes the window load the workspace: something may have happened before this.
      () => deliverHere(meetingRecordId, { kind: "access" }),
    );
  }
  const joined = bus;
  joined.connections.add(connection);
  return () => {
    joined.connections.delete(connection);
    if (joined.connections.size === 0 && buses.get(meetingRecordId) === joined) {
      buses.delete(meetingRecordId);
      joined.stopListening();
    }
  };
}

/** Closes every open workspace of someone who was removed. */
export function disconnectActor(meetingRecordId: string, actorId: string): void {
  relay(meetingRecordId, { kind: "gone", actorId });
  disconnectHere(meetingRecordId, actorId);
}

function disconnectHere(meetingRecordId: string, actorId: string): void {
  for (const connection of [...(buses.get(meetingRecordId)?.connections ?? [])]) {
    if (connection.actorId === actorId) connection.close();
  }
}

/** Rights in this meeting changed: every open stream looks again. */
export function recheckWorkspaceAccess(meetingRecordId: string): void {
  relay(meetingRecordId, { kind: "recheck" });
  recheckHere(meetingRecordId);
}

function recheckHere(meetingRecordId: string): void {
  for (const connection of [...(buses.get(meetingRecordId)?.connections ?? [])]) connection.recheck();
}
