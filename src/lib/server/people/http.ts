import { NextResponse } from "next/server";
import type { z } from "zod";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser, type SessionUser } from "@/lib/server/session";
import { statusOf } from "./model";

/** What every People route does first and last. */

export const refuse = (status: number, message: string, code?: string) => NextResponse.json({ ok: false, message, ...(code ? { code } : {}) }, { status });

/** The signed-in user, or the response to send instead. */
export async function signedIn(bucket: string, perMinute: number): Promise<{ user: SessionUser; denied: null } | { user: null; denied: NextResponse }> {
  const user = await getSessionUser();
  if (!user) return { user: null, denied: refuse(401, "Sign in.") };
  if (!rateLimit(`${bucket}:${user.id}`, perMinute, 60_000).allowed) return { user: null, denied: refuse(429, "Too many requests. Wait a minute.") };
  return { user, denied: null };
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T): Promise<{ data: z.output<T>; denied: null } | { data: null; denied: NextResponse }> {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  return parsed.success ? { data: parsed.data, denied: null } : { data: null, denied: refuse(400, parsed.error.issues[0]?.message ?? "Check what you entered.", "invalid") };
}

/** Sends a service result with the status its code stands for. */
export const reply = (result: { ok: true } | { ok: false; code: string; message: string }) => NextResponse.json(result, { status: result.ok ? 200 : statusOf(result.code) });
