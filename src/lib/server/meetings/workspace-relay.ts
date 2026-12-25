import { createHmac, randomUUID } from "node:crypto";
import { createClient, type RealtimeChannel, type SupabaseClient } from "@supabase/supabase-js";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { later } from "@/lib/server/communicate/events";

/**
 * Carries workspace news between server instances, through Supabase Realtime.
 *
 * On a serverless host two people in one meeting can be served by different
 * instances. Each instance listens for the meetings it has open windows of.
 * The topic is an HMAC only servers can make, and the content is encrypted:
 * it holds what was written in the meeting. On one server it isn't needed.
 */

export const relayNeeded = () => process.env.VERCEL === "1" || process.env.MULTIPLE_INSTANCES === "true";

const SELF = randomUUID();
/** Supabase refuses messages over 256 KB on the smallest plan. */
const MAX_CHARS = 200_000;
export type RelayMessage<T> = { kind: "event"; event: T } | { kind: "gone"; actorId: string } | { kind: "recheck" } | { kind: "reload" };

const topicOf = (meetingRecordId: string) =>
  `workspace-${createHmac("sha256", process.env.APP_ENCRYPTION_KEY ?? "").update(`workspace-topic:${meetingRecordId}`).digest("base64url")}`;

const settings = () => ({ url: process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SECRET_KEY });

/** One after the other per meeting, so an older state never arrives last. */
const queues = new Map<string, Promise<void>>();

export function relay<T>(meetingRecordId: string, message: RelayMessage<T>): void {
  const { url, key } = settings();
  if (!relayNeeded() || !url || !key || !process.env.APP_ENCRYPTION_KEY) return;
  let sealed = encryptSecret(JSON.stringify(message));
  if (sealed.length > MAX_CHARS) sealed = encryptSecret(JSON.stringify({ kind: "reload" }));
  const body = JSON.stringify({ messages: [{ topic: topicOf(meetingRecordId), event: "news", payload: { from: SELF, sealed } }] });
  const send = async () => {
    const response = await fetch(`${url}/realtime/v1/api/broadcast`, { method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(5_000) });
    if (!response.ok) throw new Error(`Realtime answered ${response.status}`);
  };
  const sending = (queues.get(meetingRecordId) ?? Promise.resolve())
    .then(send)
    .catch((error) => console.error("[workspace] news not relayed", error instanceof Error ? error.message : "unknown"));
  queues.set(meetingRecordId, sending);
  void sending.then(() => queues.get(meetingRecordId) === sending && queues.delete(meetingRecordId));
  later(() => sending);
}

let client: SupabaseClient | null = null;

/** Listens for one meeting. `onReady` runs whenever listening (re)starts: what came before was missed. */
export function listen<T>(meetingRecordId: string, onMessage: (message: RelayMessage<T>) => void, onReady: () => void): () => void {
  const { url, key } = settings();
  if (!relayNeeded() || !url || !key || !process.env.APP_ENCRYPTION_KEY) return () => {};
  client ??= createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const connected = client;
  const channel: RealtimeChannel = connected
    .channel(topicOf(meetingRecordId))
    .on("broadcast", { event: "news" }, ({ payload }) => {
      const { from, sealed } = (payload ?? {}) as { from?: unknown; sealed?: unknown };
      if (from === SELF || typeof sealed !== "string") return;
      const opened = decryptSecret(sealed);
      if (opened) onMessage(JSON.parse(opened) as RelayMessage<T>);
    })
    .subscribe((status, error) => {
      if (status === "SUBSCRIBED") onReady();
      else if (status !== "CLOSED") console.error("[workspace] relay", status, error?.message ?? "");
    });
  return () => void connected.removeChannel(channel);
}
