/**
 * Fixed-window rate limiting for auth and AI endpoints (Part 8).
 *
 * It counts in this process only: a cheap first barrier. Limits that must hold
 * on every instance are counted in the database (shared-rate-limit.ts).
 */

interface WindowState {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, WindowState>();
const SWEEP_MS = 60_000;
let sweptAt = 0;

/** Finished windows are forgotten, or every address ever seen would stay in memory. */
function sweep(now: number): void {
  if (now - sweptAt < SWEEP_MS) return;
  sweptAt = now;
  for (const [key, state] of buckets) if (state.resetAt <= now) buckets.delete(key);
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
  sweep(now);
  const state = buckets.get(key);

  if (!state || state.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: limit - 1, retryAfterMs: 0 };
  }

  state.count += 1;
  if (state.count > limit) {
    return { allowed: false, remaining: 0, retryAfterMs: state.resetAt - now };
  }
  return { allowed: true, remaining: limit - state.count, retryAfterMs: 0 };
}

/** Test helper — clears all windows. */
export function resetRateLimits(): void {
  buckets.clear();
}

/** Test helper — how many windows are remembered. */
export const rememberedWindows = (): number => buckets.size;

/**
 * The caller's address, for rate limits and the audit log. Proxies append to
 * x-forwarded-for, so only the entries at the end are written by ours; what
 * comes before is whatever the caller sent. TRUSTED_PROXY_HOPS says how many
 * proxies of our own stand in front of the app (1 unless set).
 */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const hops = Math.max(1, Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? "1", 10) || 1);
    const entries = forwarded.split(",").map((entry) => entry.trim());
    return entries[Math.max(0, entries.length - hops)] || "unknown";
  }
  return request.headers.get("x-real-ip") ?? "unknown";
}
