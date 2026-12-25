import type { Instrumentation } from "next";

/** Runs once when the server starts: says what would hurt in production. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.NODE_ENV !== "production") return;
  const { correctHostedSettings } = await import("@/lib/hosted-settings");
  const corrected = correctHostedSettings(process.env);
  const { startupProblems } = await import("@/lib/server/startup-check");
  for (const problem of [...corrected, ...startupProblems(process.env)]) {
    console.warn(JSON.stringify({ level: "warn", time: new Date().toISOString(), kind: "startup", message: problem }));
  }
  const { databaseBehind } = await import("@/lib/server/schema-check");
  // Not waited for: the first visitor shouldn't.
  void databaseBehind().then(
    (missing) => missing && console.error(JSON.stringify({ level: "error", time: new Date().toISOString(), kind: "startup", message: `The database is behind this version: migration ${missing} is missing. Run "npx prisma migrate deploy".` })),
    () => undefined,
  );
}

/** Every error a page, route or action didn't handle itself. */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { reportError } = await import("@/lib/server/report-error");
  const id = request.headers["x-request-id"];
  reportError(error, {
    kind: "request",
    where: context.routePath,
    method: request.method,
    digest: (error as { digest?: string } | null)?.digest,
    requestId: typeof id === "string" ? id.slice(0, 100) : undefined,
  });
};
