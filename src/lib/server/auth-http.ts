import { NextResponse } from "next/server";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";
import { sharedRateLimit } from "@/lib/server/shared-rate-limit";
import { safePath } from "@/lib/safe-next";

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
 * The same limit counted in the database, so it holds on every instance, and
 * per account as well: guesses at one address from many computers add up.
 */
export async function limitedEverywhere(request: Request, bucket: string, limit: number, account?: { email: string; limit: number }) {
  const local = limited(request, bucket, limit);
  if (local) return local;
  const [caller, target] = await Promise.all([
    sharedRateLimit(`${bucket}:${clientIp(request)}`, limit, 60_000),
    account ? sharedRateLimit(`${bucket}:account:${account.email}`, account.limit, 15 * 60_000) : true,
  ]).catch((error) => {
    // Supabase Auth has limits of its own; a database hiccup shouldn't lock everyone out.
    console.error("[auth] shared rate limit unavailable", error instanceof Error ? error.name : "unknown");
    return [true, true];
  });
  if (caller && target) return null;
  return NextResponse.json(
    { ok: false, code: "rate-limited", message: caller ? "Too many attempts for this address. Try again in 15 minutes." : "Too many attempts. Wait a minute and try again." },
    { status: 429, headers: { "Retry-After": caller ? "900" : "60" } },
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
  return safePath(value) ?? fallback;
}

/** Where the confirmation email leads: the page somebody came for, else the setup of the account. */
export function confirmationUrl(request: Request, next?: string): string {
  return `${appOrigin(request)}/auth/callback?next=${encodeURIComponent(safeNext(next, "/onboarding"))}`;
}
