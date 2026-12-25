import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/server/db", () => ({ prisma: {} }));
vi.mock("@/lib/server/tenant", () => ({ getTenantContext: async () => null }));
vi.mock("@/lib/server/settings/org-policy", () => ({ getOrgPolicy: async () => ({ aiEnabled: true }) }));

import { aiConfigured, runLlm, streamLlm } from "@/lib/server/ai/gateway";

const sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
let answer: () => Response;

beforeEach(() => {
  sent.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return answer();
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const set = (base = "https://ai.example/v4/", key = "test-key", model = "some-model") => {
  vi.stubEnv("AI_BASE_URL", base);
  vi.stubEnv("AI_API_KEY", key);
  vi.stubEnv("AI_MODEL", model);
};

describe("the AI provider from server settings", () => {
  it("asks the configured address, with key and model", async () => {
    set();
    answer = () => Response.json({ choices: [{ message: { content: "Done" } }] });
    expect(await aiConfigured()).toBe(true);
    expect(sent).toHaveLength(0);
    expect((await runLlm({ system: "s", user: "u" })).text).toBe("Done");
    expect(sent[0]!.url).toBe("https://ai.example/v4/chat/completions");
    expect(sent[0]!.headers.Authorization).toBe("Bearer test-key");
    expect(sent[0]!.body.model).toBe("some-model");
  });

  it("streams from it too", async () => {
    set();
    answer = () => new Response('data: {"choices":[{"delta":{"content":"Hel"}}]}\n\ndata: {"choices":[{"delta":{"content":"lo"}}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
    let text = "";
    for await (const part of streamLlm({ system: "s", user: "u" })) text += part;
    expect(text).toBe("Hello");
    expect(sent[0]!.body).toMatchObject({ model: "some-model", stream: true });
  });

  it("counts half a configuration as none", async () => {
    set("https://ai.example/v4", "");
    expect(await aiConfigured()).toBe(false);
    set("", "test-key");
    expect(await aiConfigured()).toBe(false);
  });
});
