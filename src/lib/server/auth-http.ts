import { NextResponse } from "next/server";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/** Shared plumbing for the /api/auth/* route handlers. */

export function fail(code: string, message: string, status: number) {
  return NextResponse.json({ ok: false, code, message }, { status });
}

/** Returns a 429 response when the caller exceeds the window, else null. */
export function limited(request: Request, bucket: string, limit: number, windowMs = 60_000) {
  const result = rateLimit(`${bucket}:${clientIp(request)}`, limit, windowMs);
  if (result.allowed) return null;
  return NextResponse.json(
    { ok: false, code: "rate-limited", message: "Too many attempts. Wait a minute and try again." },
    { status: 429, headers: { "Retry-After": String(Math.ceil(result.retryAfterMs / 1000)) } },
  );
}

/**
 * Public origin used in email links. APP_URL must be set in deployed
 * environments (request.url can be an internal address behind a proxy) and
 * must be in the Supabase Auth redirect allow-list.
 */
export function appOrigin(request: Request): string {
  const configured = process.env.APP_URL?.replace(/\/$/, "");
  return configured || new URL(request.url).origin;
}

/** Only same-site relative paths are accepted as post-auth destinations. */
export function safeNext(value: string | null | undefined, fallback = "/home"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) {
    return fallback;
  }
  return value;
}
