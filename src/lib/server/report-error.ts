import { createHash } from "node:crypto";

/**
 * One line of JSON for each failure, so a log service can count and search
 * them. With ALERT_WEBHOOK_URL set, new kinds of failure are also posted there
 * (a chat channel or an on-call service).
 *
 * Only what helps to find the fault is written: never bodies, cookies, query
 * strings or real addresses of pages, because links here contain secrets.
 * `where` is a route pattern such as /meet/[token], or the name of a job.
 */

export interface Failure {
  where: string;
  kind: "request" | "job" | "startup";
  method?: string;
  /** Next's fingerprint of the error; error pages show it as the reference. */
  digest?: string;
  requestId?: string;
}

const ALERT_PAUSE_MS = 10 * 60_000;
const alerted = new Map<string, number>();

/** Secrets can end up in messages: addresses with a password, tokens, keys. */
export function cleanMessage(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'`]+/gi, "[address]")
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[email]")
    .replace(/\b(?=[\w-]*\d)[\w-]{24,}\b/g, "[value]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 500);
}

export function reportError(error: unknown, failure: Failure): void {
  const name = error instanceof Error ? error.name : "Unknown";
  const code = typeof (error as { code?: unknown } | null)?.code === "string" ? (error as { code: string }).code : undefined;
  const entry = {
    level: "error",
    time: new Date().toISOString(),
    ...failure,
    name,
    code,
    message: cleanMessage(error instanceof Error ? error.message : String(error)),
    stack: error instanceof Error ? error.stack?.split("\n").slice(1, 6).map((line) => cleanMessage(line)) : undefined,
  };
  console.error(JSON.stringify(entry));

  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) return;
  const key = createHash("sha256").update(`${failure.where}|${name}|${code ?? ""}`).digest("hex");
  const now = Date.now();
  if (now - (alerted.get(key) ?? 0) < ALERT_PAUSE_MS) return;
  if (alerted.size > 500) alerted.clear();
  alerted.set(key, now);
  void fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({ text: `MeetingOS: ${name}${code ? ` ${code}` : ""} in ${failure.where}. ${entry.message}` }),
  }).catch(() => undefined);
}
