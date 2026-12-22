/**
 * The workspace event bus — the real-time backbone of the Live Room.
 *
 * One in-process bus per meeting: accepted ops and presence relays are
 * published here and streamed to every connected participant over SSE
 * (`/api/meetings/[id]/workspace/events`). Each event carries a monotonic
 * `seq` so reconnecting clients can replay exactly what they missed from a
 * bounded in-memory ring buffer before continuing live.
 *
 * Design notes:
 * - Durable state lives ONLY in the database; the bus is acceleration, not
 *   storage. A server restart costs a reconnect + one snapshot refetch.
 * - High-frequency traffic (cursor movement) flows only through the bus —
 *   never through database writes.
 * - Single-process dev server, so a module-level map is the right scope.
 */

import type {
  WorkspaceOpEvent,
  WorkspacePresenceEvent,
  WorkspaceSseEvent,
} from "@/lib/workspace/protocol";

/** What callers publish: either event shape, before sequencing. */
export type WorkspacePublishableEvent =
  | Omit<WorkspaceOpEvent, "seq" | "ts">
  | Omit<WorkspacePresenceEvent, "seq" | "ts">;

const RING_SIZE = 512;

interface Bus {
  nextSeq: number;
  ring: WorkspaceSseEvent[];
  subscribers: Set<(event: WorkspaceSseEvent) => void>;
}

const buses = new Map<string, Bus>();
const globalBusKey = Symbol.for("meetingos.workspace-bus");
// Survive Next dev module reloads by parking the map on the global scope.
const globalScope = globalThis as { [key: symbol]: Map<string, Bus> | undefined };
const globalBuses = globalScope[globalBusKey] ?? buses;
globalScope[globalBusKey] = globalBuses;

function busFor(meetingRecordId: string): Bus {
  let bus = globalBuses.get(meetingRecordId);
  if (!bus) {
    bus = { nextSeq: 1, ring: [], subscribers: new Set() };
    globalBuses.set(meetingRecordId, bus);
  }
  return bus;
}

/** Publishes an op or presence event to every subscriber (and the ring). */
export function publishWorkspaceEvent(
  meetingRecordId: string,
  event: WorkspacePublishableEvent,
): WorkspaceSseEvent {
  const bus = busFor(meetingRecordId);
  const full = { ...event, seq: bus.nextSeq++, ts: Date.now() } as WorkspaceSseEvent;
  bus.ring.push(full);
  if (bus.ring.length > RING_SIZE) bus.ring.splice(0, bus.ring.length - RING_SIZE);
  for (const subscriber of bus.subscribers) {
    try {
      subscriber(full);
    } catch {
      // A dead subscriber must never break publication.
    }
  }
  return full;
}

/**
 * Subscribes to live events, replaying anything after `lastSeq` first.
 * Returns an unsubscribe function.
 */
export function subscribeWorkspaceEvents(
  meetingRecordId: string,
  lastSeq: number,
  onEvent: (event: WorkspaceSseEvent) => void,
): () => void {
  const bus = busFor(meetingRecordId);
  for (const event of bus.ring) {
    if (event.seq > lastSeq) {
      try {
        onEvent(event);
      } catch {
        // Ignore replay delivery issues; the client refetches on reconnect.
      }
    }
  }
  bus.subscribers.add(onEvent);
  return () => {
    bus.subscribers.delete(onEvent);
  };
}

/** The latest seq issued for a meeting (for tests and diagnostics). */
export function workspaceEventSeq(meetingRecordId: string): number {
  return busFor(meetingRecordId).nextSeq - 1;
}
