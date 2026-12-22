/**
 * Fixed-window rate limiting for auth and AI endpoints (Part 8).
 *
 * Honest scope: this is an in-process limiter — sufficient to blunt abuse of
 * a single server instance and to satisfy the automated tests. A distributed
 * deployment (multiple instances) needs a shared store (Redis) and should
 * replace this module behind the same interface.
 */

interface WindowState {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, WindowState>();

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export function rateLimit(key: string, limit: number, windowMs: number): RateLimitResult {
  const now = Date.now();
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

/** Best-effort client IP for rate-limit keys (proxy-aware). */
export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0]!.trim();
  return request.headers.get("x-real-ip") ?? "unknown";
}
