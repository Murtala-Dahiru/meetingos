import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { contentSecurityPolicy } from "@/lib/content-security";
import { cronRoute } from "@/lib/server/cron";
import { patientFetch } from "@/lib/server/patient-fetch";
import { rateLimit, rememberedWindows, resetRateLimits } from "@/lib/server/rate-limit";
import { cleanMessage, reportError } from "@/lib/server/report-error";
import { correctHostedSettings } from "@/lib/hosted-settings";
import { startupProblems } from "@/lib/server/startup-check";

/** What keeps the service running and tells its operator when it doesn't. Needs no database. */

let logged: string[] = [];
beforeEach(() => {
  logged = [];
  vi.spyOn(console, "error").mockImplementation((...parts: unknown[]) => void logged.push(parts.join(" ")));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("scheduled jobs", () => {
  const call = (route: (request: Request) => Promise<Response>, secret?: string) =>
    route(new Request("https://app.test/api/x/cron", { headers: secret ? { authorization: `Bearer ${secret}` } : {} }));

  it("doesn't exist without a secret, and refuses a wrong one", async () => {
    const run = vi.fn(async () => 1);
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(cronRoute("x", { run }), "anything")).status).toBe(404);
    vi.stubEnv("CRON_SECRET", "right");
    expect((await call(cronRoute("x", { run }))).status).toBe(401);
    expect((await call(cronRoute("x", { run }), "wrong")).status).toBe(401);
    expect(run).not.toHaveBeenCalled();
    expect((await call(cronRoute("x", { run }), "right")).status).toBe(200);
  });

  it("runs the remaining parts when one fails, and says so", async () => {
    vi.stubEnv("CRON_SECRET", "right");
    const response = await call(cronRoute("mail", { first: async () => { throw new Error("broken"); }, second: async () => 7 }), "right");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false, second: 7, failed: ["first"] });
    expect(JSON.parse(logged[0]!)).toMatchObject({ level: "error", where: "mail.first", kind: "job", message: "broken" });
  });
});

describe("error reports", () => {
  it("leaves out addresses, passwords and keys", () => {
    const text = cleanMessage("no reply from postgresql://admin:hunter2@db.example.com:5432/x for ann@example.com with sk_live_0123456789abcdefghijkl");
    expect(text).toBe("no reply from [address] for [email] with [value]");
  });

  it("alerts once for the same failure", () => {
    const post = vi.fn(async () => new Response());
    vi.stubGlobal("fetch", post);
    vi.stubEnv("ALERT_WEBHOOK_URL", "https://alerts.test/hook");
    for (let i = 0; i < 5; i++) reportError(new Error("same"), { kind: "request", where: "/only-here" });
    reportError(new Error("same"), { kind: "request", where: "/somewhere-else" });
    expect(logged).toHaveLength(6);
    expect(post).toHaveBeenCalledTimes(2);
  });
});

describe("start-up check", () => {
  const complete = {
    DATABASE_URL: "x", SUPABASE_URL: "x", SUPABASE_SECRET_KEY: "x", NEXT_PUBLIC_SUPABASE_URL: "x", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "x", APP_ENCRYPTION_KEY: "x",
    APP_URL: "https://app.example.com", CRON_SECRET: "x", LIVEKIT_URL: "wss://media.example.com", MAIL_API_KEY: "x", MAIL_FROM: "x", SUPPORT_EMAIL: "x",
  };
  it("is quiet when everything is there", () => expect(startupProblems(complete)).toEqual([]));
  it("names what is missing or dangerous, without values", () => {
    const problems = startupProblems({ ...complete, APP_URL: "http://app.example.com", DEMO_MODE_ENABLED: "true", DATABASE_URL: "", LIVEKIT_URL: "ws://localhost:7880" }).join("\n");
    for (const name of ["APP_URL", "DEMO_MODE_ENABLED", "DATABASE_URL", "LIVEKIT_URL"]) expect(problems).toContain(name);
    expect(problems).not.toContain("example.com");
  });
  it("asks for less on somebody's own computer", () => expect(startupProblems({ ...complete, APP_URL: "http://localhost:3000", CRON_SECRET: "" })).toEqual([]));
});

describe("settings copied from a local computer to Vercel", () => {
  const local = { VERCEL: "1", VERCEL_ENV: "production", VERCEL_PROJECT_PRODUCTION_URL: "site.example", VERCEL_URL: "one-deployment.example", APP_URL: "http://localhost:3000", LIVEKIT_URL: "ws://localhost:7880" };
  const after = (env: Record<string, string | undefined>) => {
    const copy = { ...env };
    const said = correctHostedSettings(copy).length;
    return [copy.APP_URL, copy.LIVEKIT_URL, said];
  };
  it("don't send anybody to localhost", () => {
    expect(after(local)).toEqual(["https://site.example", undefined, 2]);
    expect(after({ ...local, VERCEL_ENV: "preview" })[0]).toBe("https://one-deployment.example");
    expect(after({ ...local, APP_URL: undefined })[0]).toBe("https://site.example");
  });
  it("leaves real addresses, and other hosts, alone", () => {
    const real = { ...local, APP_URL: "https://own.example", LIVEKIT_URL: "wss://video.example" };
    expect(after(real)).toEqual(["https://own.example", "wss://video.example", 0]);
    expect(after({ ...local, VERCEL: undefined })).toEqual(["http://localhost:3000", "ws://localhost:7880", 0]);
  });
});

describe("rate limits in memory", () => {
  it("forgets windows that are over", () => {
    vi.useFakeTimers();
    resetRateLimits();
    for (let i = 0; i < 1000; i++) rateLimit(`address-${i}`, 5, 1000);
    expect(rememberedWindows()).toBe(1000);
    vi.advanceTimersByTime(120_000);
    rateLimit("another", 5, 1000);
    expect(rememberedWindows()).toBe(1);
  });
  it("still counts within a window", () => {
    resetRateLimits();
    expect([1, 2, 3].map(() => rateLimit("same", 2, 60_000).allowed)).toEqual([true, true, false]);
  });
});

describe("content security policy", () => {
  const env = { supabaseUrl: "https://ref.supabase.co", livekitUrl: "wss://team.livekit.cloud" };
  const rule = (policy: string, name: string) => policy.split("; ").find((part) => part.startsWith(`${name} `)) ?? "";

  it("runs only marked scripts in the signed-in app", () => {
    const scripts = rule(contentSecurityPolicy({ nonce: "abc", embeddable: false, env }), "script-src");
    expect(scripts).toContain("'nonce-abc'");
    expect(scripts).not.toContain("'unsafe-inline'");
    expect(scripts).not.toContain("'unsafe-eval'");
  });
  it("connects only to the app, Supabase and the media server", () => {
    const connect = rule(contentSecurityPolicy({ nonce: "abc", embeddable: false, env }), "connect-src");
    for (const origin of ["https://ref.supabase.co", "wss://ref.supabase.co", "wss://team.livekit.cloud"]) expect(connect).toContain(origin);
    expect(connect.split(" ")).not.toContain("https:");
  });
  it("lets only booking pages be framed by other sites", () => {
    expect(contentSecurityPolicy({ nonce: null, embeddable: true, env })).not.toContain("frame-ancestors");
    expect(contentSecurityPolicy({ nonce: null, embeddable: false, env })).toContain("frame-ancestors 'self'");
  });
});

describe("calls to Storage", () => {
  const upload = "https://ref.supabase.co/storage/v1/object/files/a";
  const answers = (...statuses: number[]) => {
    const calls = vi.fn(async (...request: [string, RequestInit]) => (void request, new Response("{}", { status: statuses.shift()! })));
    vi.stubGlobal("fetch", calls);
    return calls;
  };
  it("tries again after a passing fault, and may then replace its own first attempt", async () => {
    const calls = answers(520, 200);
    expect((await patientFetch(upload, { method: "POST", headers: { "x-upsert": "false" }, body: "x" })).status).toBe(200);
    expect(calls.mock.calls.map(([, init]) => new Headers(init.headers).get("x-upsert"))).toEqual(["false", "true"]);
  });
  it("takes a refusal for an answer, and gives up in the end", async () => {
    expect((answers(403), await patientFetch(upload)).status).toBe(403);
    const calls = answers(503, 503, 503, 200);
    expect((await patientFetch(upload)).status).toBe(503);
    expect(calls).toHaveBeenCalledTimes(3);
  });
  it("never repeats account operations", async () => {
    const calls = answers(503, 200);
    expect((await patientFetch("https://ref.supabase.co/auth/v1/admin/users", { method: "POST" })).status).toBe(503);
    expect(calls).toHaveBeenCalledTimes(1);
  });
});
