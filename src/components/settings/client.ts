/** Requests of the settings pages. */
export type Reply<T> = ({ ok: true } & T) | { ok: false; code?: string; message: string; field?: string };

export async function request<T extends object = object>(path: string, method = "GET", body?: unknown): Promise<Reply<T>> {
  try {
    const response = await fetch(path, { method, ...(body === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) });
    const answer = (await response.json().catch(() => null)) as Reply<T> | null;
    if (answer && typeof answer.ok === "boolean") return answer.ok || answer.message ? answer : { ...answer, message: "That didn't work. Try again." };
    return { ok: false, message: "The server didn't answer as expected. Try again." };
  } catch {
    return { ok: false, message: "The server can't be reached. Check your connection and try again." };
  }
}
export const saveSchedule = (change: object) => request("/api/settings/schedule", "PATCH", change);
export const saveAi = (change: object) => request("/api/ai/preferences", "PATCH", change);
export const saveChat = async (change: object) => request("/api/communicate/presence", "PATCH", change);
