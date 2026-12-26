import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/health/services/route";
import { checkServices } from "@/lib/server/service-check";

const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status });
const find = (list: Awaited<ReturnType<typeof checkServices>>, name: string) => list.find((item) => item.service === name)!;

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("service check", () => {
  it("names what is missing and what to register", async () => {
    vi.stubEnv("APP_URL", "https://app.test");
    vi.stubGlobal("fetch", async () => json({}, 500));
    const list = await checkServices({ APP_URL: "https://app.test" });
    expect(find(list, "Video (LiveKit)")).toMatchObject({ state: "missing", missing: ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"], addresses: ["https://app.test/api/meetings/livekit-webhook"] });
    expect(find(list, "Gmail")).toMatchObject({ state: "missing", addresses: ["https://app.test/api/inbox/oauth/gmail/callback"] });
  });

  it("tells a known app from an unknown one, and never shows a value", async () => {
    vi.stubEnv("APP_URL", "https://app.test");
    vi.stubEnv("GMAIL_CLIENT_ID", "client-value");
    vi.stubEnv("GMAIL_CLIENT_SECRET", "secret-value");
    let error = "invalid_grant";
    vi.stubGlobal("fetch", async () => json({ error }, 400));
    expect(find(await checkServices(), "Gmail").state).toBe("accepted");
    error = "invalid_client";
    const list = await checkServices();
    expect(find(list, "Gmail").state).toBe("failing");
    expect(JSON.stringify(list)).not.toMatch(/client-value|secret-value/);
  });

  it("refuses a video server nobody outside can reach", async () => {
    const env = { APP_URL: "https://app.test", LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" };
    expect(find(await checkServices({ ...env, LIVEKIT_URL: "ws://192.168.0.4:7880" }), "Video (LiveKit)").state).toBe("failing");
    expect(find(await checkServices({ ...env, LIVEKIT_URL: "ws://video.test" }), "Video (LiveKit)").detail).toContain("wss://");
  });

  it("answers only with the secret", async () => {
    vi.stubEnv("CRON_SECRET", "");
    expect((await GET(new Request("https://app.test/"))).status).toBe(404);
    vi.stubEnv("CRON_SECRET", "right");
    expect((await GET(new Request("https://app.test/", { headers: { authorization: "Bearer wrong" } }))).status).toBe(401);
  });
});
