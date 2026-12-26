import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { reportError } from "./report-error";

const digest = (value: string) => createHash("sha256").update(value).digest();

/** Null if the request carries the secret. Without a secret on the server the route doesn't exist. */
export function cronAllowed(request: Request): Response | null {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ ok: false }, { status: 404 });
  const right = timingSafeEqual(digest(request.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
  return right ? null : NextResponse.json({ ok: false }, { status: 401 });
}

/**
 * A route a scheduler calls with `Authorization: Bearer $CRON_SECRET`. It
 * doesn't exist without the secret. The parts run one after another, and one
 * that fails doesn't stop the others; the answer is then 500, so that the
 * scheduler's own alarm goes off too.
 */
export function cronRoute(name: string, parts: Record<string, () => Promise<unknown>>) {
  return async function GET(request: Request) {
    const refused = cronAllowed(request);
    if (refused) return refused;
    const results: Record<string, unknown> = {};
    const failed: string[] = [];
    for (const [part, run] of Object.entries(parts)) {
      try {
        results[part] = await run();
      } catch (error) {
        failed.push(part);
        reportError(error, { kind: "job", where: `${name}.${part}` });
      }
    }
    return NextResponse.json({ ok: failed.length === 0, ...results, ...(failed.length > 0 ? { failed } : {}) }, { status: failed.length > 0 ? 500 : 200 });
  };
}
