import { NextResponse } from "next/server";
import type { z } from "zod";
import { rateLimit } from "@/lib/server/rate-limit";
import { getTenantContext, type TenantContext } from "@/lib/server/tenant";
import type { FailCode, Result } from "./access";

/** What every Communicate route does first and last. */

const STATUS: Record<FailCode, number> = { "not-found": 404, forbidden: 403, invalid: 400, conflict: 409, expired: 410, unavailable: 503, "rate-limited": 429 };

export const refuse = (code: FailCode | "unauthorized", message: string) =>
  NextResponse.json({ ok: false, code, message }, { status: code === "unauthorized" ? 401 : STATUS[code] });

export const reply = <T>(result: Result<T>) =>
  result.ok ? NextResponse.json({ ok: true, data: result.data ?? null }, { headers: { "Cache-Control": "private, no-store" } }) : refuse(result.code, result.message);

type Params = Record<string, string>;

interface Handler<T> {
  (input: { ctx: TenantContext; body: T; params: Params; query: URLSearchParams; request: Request }): Promise<Result<unknown> | Response>;
}

/**
 * Wraps a route: signed in, not too often, valid input, and one answer for
 * whatever goes wrong inside. `limit` is per person and minute.
 */
export function route<T = undefined>(options: { bucket: string; limit: number; body?: z.ZodType<T> }, handler: Handler<T>) {
  return async (request: Request, { params }: { params: Promise<Params> }): Promise<Response> => {
    try {
      const ctx = await getTenantContext();
      if (!ctx) return refuse("unauthorized", "Sign in.");
      if (!rateLimit(`chat-${options.bucket}:${ctx.user.id}`, options.limit, 60_000).allowed) return refuse("rate-limited", "Too many requests. Wait a minute.");
      let body = undefined as T;
      if (options.body) {
        const parsed = options.body.safeParse(await request.json().catch(() => null));
        if (!parsed.success) return refuse("invalid", parsed.error.issues[0]?.message ?? "Check what you entered.");
        body = parsed.data;
      }
      const result = await handler({ ctx, body, params: await params, query: new URL(request.url).searchParams, request });
      return result instanceof Response ? result : reply(result);
    } catch (error) {
      console.error(`[communicate] ${options.bucket}`, error);
      return NextResponse.json({ ok: false, code: "server-error", message: "Something went wrong on our side. Try again." }, { status: 500 });
    }
  };
}
