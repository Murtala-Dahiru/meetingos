import type { AdapterAccountContext } from "@/lib/inbox/providers/types";
import { ProviderError } from "@/lib/server/inbox/providers/errors";

/**
 * Shared HTTP client for mail providers: time limits, one token refresh after
 * a 401, bounded retries that honour Retry-After, and typed errors. Provider
 * response bodies are never logged or put into messages, since they can echo
 * message content.
 */

const TIMEOUT_MS = 20_000;
/** Files of up to 25 MB take longer than questions. */
const UPLOAD_TIMEOUT_MS = 45_000;
const MAX_ATTEMPTS = 4;
const MAX_WAIT_MS = 15_000;

export interface ProviderRequest {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  json?: unknown;
  /** Sent as it is, for uploads. */
  body?: { content: Uint8Array; type: string };
  /** Writes that must not be repeated blindly (sending) set this to false. */
  retry?: boolean;
}

/** Overridable in tests. */
export const timing = {
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
};

function retryAfterMs(response: Response): number | null {
  const header = response.headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(header);
  return Number.isNaN(date) ? null : Math.max(0, date - Date.now());
}

async function errorReason(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { code?: string | number; status?: string; errors?: { reason?: string }[] };
    };
    return String(body.error?.errors?.[0]?.reason ?? body.error?.status ?? body.error?.code ?? "");
  } catch {
    return "";
  }
}

export async function providerFetch(
  account: AdapterAccountContext,
  url: string,
  request: ProviderRequest = {},
): Promise<Response> {
  if (!account.getAccessToken) throw new ProviderError("auth", "No credentials for this account");
  const mayRetry = request.retry !== false;
  const isWrite = (request.method ?? "GET") !== "GET";
  let token = await account.getAccessToken();
  let refreshed = false;
  let lastError: ProviderError | null = null;

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 0 && lastError) {
      const backoff = lastError.retryAfterMs ?? 500 * 2 ** (attempt - 1) + Math.random() * 250;
      // A long wait belongs to the background scheduler, not to this request.
      if (backoff > MAX_WAIT_MS) throw lastError;
      await timing.sleep(backoff);
    }

    let response: Response;
    try {
      response = await fetch(url, {
        method: request.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(request.body ? { "Content-Type": request.body.type } : request.json !== undefined ? { "Content-Type": "application/json" } : {}),
          ...request.headers,
        },
        body: request.body ? new Uint8Array(request.body.content) : request.json !== undefined ? JSON.stringify(request.json) : undefined,
        signal: AbortSignal.timeout(request.body ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS),
        redirect: "error",
      });
    } catch (cause) {
      lastError = new ProviderError("unavailable", "No answer from the mail provider", {
        ambiguous: isWrite,
        cause,
      });
      if (!mayRetry) throw lastError;
      continue;
    }

    if (response.ok) return response;

    if (response.status === 401) {
      if (refreshed) throw new ProviderError("auth", "The provider rejected the access token");
      refreshed = true;
      token = await account.getAccessToken({ forceRefresh: true });
      attempt -= 1; // the refresh is not a retry of a failed operation
      lastError = null;
      continue;
    }

    const reason = await errorReason(response);
    const limited =
      response.status === 429 ||
      (response.status === 403 && /ratelimit|quota/i.test(reason));
    if (limited) {
      lastError = new ProviderError("rate-limited", "Rate limited", { retryAfterMs: retryAfterMs(response) });
      // The provider refused before acting, so a repeat is safe even for writes.
      continue;
    }
    if (response.status >= 500) {
      lastError = new ProviderError("unavailable", `Provider error ${response.status}`, {
        retryAfterMs: retryAfterMs(response),
        ambiguous: isWrite,
      });
      if (!mayRetry) throw lastError;
      continue;
    }
    if (response.status === 403) throw new ProviderError("forbidden", `Forbidden ${reason}`.trim());
    if (response.status === 404) throw new ProviderError("not-found", "Not found");
    if (response.status === 409 || response.status === 412) {
      throw new ProviderError("conflict", `Conflict ${response.status}`);
    }
    if (response.status === 410) throw new ProviderError("cursor-expired", "Position expired");
    throw new ProviderError("rejected", `Provider refused the request (${response.status} ${reason})`.trim());
  }

  throw lastError ?? new ProviderError("unavailable", "The mail provider did not answer");
}

export async function providerJson<T>(
  account: AdapterAccountContext,
  url: string,
  request: ProviderRequest = {},
): Promise<T> {
  const response = await providerFetch(account, url, request);
  const text = await response.text();
  try {
    return (text ? JSON.parse(text) : {}) as T;
  } catch (cause) {
    throw new ProviderError("unavailable", "Unreadable answer from the mail provider", { cause });
  }
}

/** Runs tasks with bounded parallelism, preserving order. */
export async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next;
        next += 1;
        results[index] = await task(items[index]!);
      }
    }),
  );
  return results;
}
