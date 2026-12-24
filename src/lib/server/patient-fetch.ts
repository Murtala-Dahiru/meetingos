const PASSING_FAULTS = new Set([500, 502, 503, 504, 520, 521, 522, 523, 524]);

/**
 * `fetch` for calls to Storage. The gateway in front of it sometimes answers
 * 5xx, or nothing, for a moment; without another try somebody's upload fails.
 * Only Storage: repeating an account operation could do it twice.
 *
 * Names in Storage are random and used once, so sending a file again can only
 * meet our own first attempt, which it may replace.
 */
export async function patientFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const address = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (!new URL(address).pathname.startsWith("/storage/v1/") || init?.body instanceof ReadableStream) return fetch(input, init);
  for (let attempt = 1; ; attempt += 1) {
    const headers = new Headers(init?.headers);
    if (attempt > 1 && headers.has("x-upsert")) headers.set("x-upsert", "true");
    try {
      const response = await fetch(input, { ...init, headers });
      if (attempt === 3 || !PASSING_FAULTS.has(response.status)) return response;
      await response.body?.cancel().catch(() => undefined);
    } catch (error) {
      if (attempt === 3 || init?.signal?.aborted) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 300 * attempt));
  }
}
