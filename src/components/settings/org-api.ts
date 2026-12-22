/** Small client for the /api/orgs endpoints (server authorizes every call). */
export type ApiResult<T> = { ok: true; data: T } | { ok: false; code?: string; message: string };

export async function orgApi<T>(path: string, init?: { method?: string; body?: unknown }): Promise<ApiResult<T>> {
  try {
    const response = await fetch(path, {
      method: init?.method ?? "GET",
      headers: init?.body ? { "Content-Type": "application/json" } : undefined,
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
    const payload = (await response.json().catch(() => null)) as ApiResult<T> | null;
    if (payload && typeof payload.ok === "boolean") return payload;
    return { ok: false, message: "The server didn't respond as expected. Try again." };
  } catch {
    return { ok: false, message: "Couldn't reach the server. Check your connection and try again." };
  }
}
