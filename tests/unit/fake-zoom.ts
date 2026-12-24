import { createHmac } from "node:crypto";
import { vi } from "vitest";
import { prisma } from "@/lib/server/db";
import { completeZoomConnection } from "@/lib/server/conferencing/connections";
import { startAuthorization } from "@/lib/server/inbox/providers/oauth";

/**
 * A stand-in for Zoom that keeps state: rotating refresh tokens, meetings,
 * outages. It follows the published documentation; passing against it says
 * nothing about a real Zoom account.
 */
export class FakeZoom {
  meetings = new Map<string, Record<string, unknown>>();
  requests: string[] = [];
  offline = false;
  revoked = false;
  badJoinUrl = false;
  refreshToken = "";
  accessToken = "";
  private count = 0;

  install() {
    process.env.ZOOM_CLIENT_ID = "test-client";
    process.env.ZOOM_CLIENT_SECRET = "test-secret";
    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input);
      const method = init.method ?? "GET";
      this.requests.push(`${method} ${url.pathname}`);
      if (this.offline) throw new TypeError("network down");
      const [status, body] = this.answer(url, method, init);
      return new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
    });
  }

  private tokens(): [number, unknown] {
    this.count += 1;
    this.accessToken = `access-${this.count}`;
    this.refreshToken = `refresh-${this.count}`;
    return [200, { access_token: this.accessToken, refresh_token: this.refreshToken, expires_in: 3600, token_type: "bearer", scope: "meeting:write:meeting meeting:update:meeting meeting:delete:meeting user:read:user" }];
  }

  private answer(url: URL, method: string, init: RequestInit): [number, unknown] {
    const headers = new Headers(init.headers);
    if (url.pathname === "/oauth/token") {
      if (headers.get("authorization") !== `Basic ${Buffer.from("test-client:test-secret").toString("base64")}`) return [401, { reason: "client" }];
      const form = new URLSearchParams(String(init.body));
      if (form.get("grant_type") === "authorization_code") return form.get("code") === "good-code" ? this.tokens() : [400, { error: "invalid_grant" }];
      // Every refresh token works once.
      if (this.revoked || form.get("refresh_token") !== this.refreshToken) return [400, { error: "invalid_grant" }];
      return this.tokens();
    }
    if (url.pathname === "/oauth/revoke") return [200, { status: "success" }];
    if (headers.get("authorization") !== `Bearer ${this.accessToken}`) return [401, { code: 124 }];
    if (url.pathname === "/v2/users/me") return [200, { id: "zoom-user-1", email: "host@zoom.test", display_name: "Host" }];
    if (url.pathname === "/v2/users/me/meetings" && method === "POST") {
      this.count += 1;
      const id = String(90_000_000_000 + this.count);
      this.meetings.set(id, JSON.parse(String(init.body)) as Record<string, unknown>);
      return [201, { id: Number(id), join_url: this.badJoinUrl ? "https://evil.test/j/1" : `https://us05web.zoom.us/j/${id}`, start_url: `https://us05web.zoom.us/s/${id}?zak=HOST-ONLY-SECRET` }];
    }
    const id = url.pathname.split("/").pop()!;
    if (!this.meetings.has(id)) return [404, { code: 3001 }];
    if (method === "PATCH") this.meetings.set(id, { ...this.meetings.get(id), ...(JSON.parse(String(init.body)) as object) });
    if (method === "DELETE") this.meetings.delete(id);
    return [204, null];
  }
}

export async function connectZoom(userId: string, code = "good-code") {
  const state = new URL(await startAuthorization(userId, "zoom", null)).searchParams.get("state")!;
  return completeZoomConnection(userId, { state, code });
}

/** Moves waiting work to now, as if the pause were over. */
export const skipPause = (eventId: string) => prisma.eventConference.updateMany({ where: { eventId }, data: { nextAttemptAt: new Date(0) } });

export function zoomWebhook(body: object, options: { secret?: string; at?: number } = {}): Request {
  const raw = JSON.stringify(body);
  const timestamp = String(options.at ?? Date.now());
  const signature = `v0=${createHmac("sha256", options.secret ?? "hook-secret").update(`v0:${timestamp}:${raw}`).digest("hex")}`;
  return new Request("http://localhost/api/webhooks/zoom", { method: "POST", body: raw, headers: { "x-zm-request-timestamp": timestamp, "x-zm-signature": signature } });
}
