import { createHmac } from "node:crypto";
import { after } from "next/server";
import type { ChatEvent } from "@/lib/communicate/model";

/**
 * News to open windows, through Supabase Realtime.
 *
 * Every person has a topic only they and the server know: an HMAC of their
 * id and the day. The server addresses the people who hold a seat at that
 * moment, so somebody removed from a conversation hears nothing more of it,
 * without waiting for a token to run out. Events carry ids and numbers, never
 * text. Losing one costs a delay: windows ask for what they missed.
 */

const DAY_MS = 86_400_000;
/** Both topics are served around midnight, while windows move over. */
const OVERLAP_MS = 15 * 60_000;

function topicFor(userId: string, day: number): string {
  const key = process.env.APP_ENCRYPTION_KEY;
  if (!key) throw new Error("APP_ENCRYPTION_KEY is not configured on the server");
  return `chat-${createHmac("sha256", key).update(`communicate-topic:${userId}:${day}`).digest("base64url")}`;
}

/** Handed to the signed-in person only. */
export function topicOf(userId: string, now = Date.now()): { topic: string; validUntil: string } {
  const day = Math.floor(now / DAY_MS);
  return { topic: topicFor(userId, day), validUntil: new Date((day + 1) * DAY_MS).toISOString() };
}

function topicsFor(userId: string, now: number): string[] {
  const day = Math.floor(now / DAY_MS);
  const into = now - day * DAY_MS;
  return into < OVERLAP_MS ? [topicFor(userId, day), topicFor(userId, day - 1)] : [topicFor(userId, day)];
}

export interface Address {
  to: string;
  event: ChatEvent;
}
type Transport = (addresses: Address[]) => Promise<void>;

const BATCH = 100;

async function throughSupabase(addresses: Address[]): Promise<void> {
  const url = process.env.SUPABASE_URL ?? process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!url || !key) return;
  const now = Date.now();
  const messages = addresses.flatMap(({ to, event }) => topicsFor(to, now).map((topic) => ({ topic, event: "news", payload: event })));
  const batches: (typeof messages)[] = [];
  for (let at = 0; at < messages.length; at += BATCH) batches.push(messages.slice(at, at + BATCH));
  await Promise.all(
    batches.map(async (batch) => {
      const response = await fetch(`${url}/realtime/v1/api/broadcast`, {
        method: "POST",
        headers: { apikey: key, "Content-Type": "application/json" },
        body: JSON.stringify({ messages: batch }),
        signal: AbortSignal.timeout(5_000),
      });
      if (!response.ok) throw new Error(`Realtime answered ${response.status}`);
    }),
  );
}

let transport: Transport = throughSupabase;
/** Tests listen here instead. Returns the previous one. */
export function setTransport(next: Transport | null): void {
  transport = next ?? throughSupabase;
}

/** Runs once the response is out, and keeps a serverless instance alive for it. */
export function later(work: () => Promise<unknown>): void {
  const run = () => work().catch((error) => console.error("[communicate] after response", error instanceof Error ? error.message : error));
  try {
    after(run);
  } catch {
    // Outside a request: scheduler and tests.
    const work = run().finally(() => background.delete(work));
    background.add(work);
  }
}

const background = new Set<Promise<unknown>>();
/** Waits for work started outside a request, and for what that started. */
export async function settled(): Promise<void> {
  while (background.size > 0) await Promise.all(background);
}

export function publish(userIds: Iterable<string>, event: ChatEvent): void {
  const addresses = [...new Set(userIds)].map((to) => ({ to, event }));
  if (addresses.length === 0) return;
  const send = async () => {
    try {
      await transport(addresses);
    } catch (error) {
      // Hearing the same news twice changes nothing. Late news about typing would.
      if (event.k === "typing") throw error;
      await new Promise((resolve) => setTimeout(resolve, 400));
      await transport(addresses);
    }
  };
  // At once, not after the response: what happened is in the database already, and somebody waits for it.
  const sending = send();
  sending.catch(() => undefined);
  later(() => sending);
}
