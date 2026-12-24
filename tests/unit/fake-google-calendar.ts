import { vi } from "vitest";
import { parseRrule } from "@/lib/server/calendar/ics";
import { expandSeries } from "@/lib/server/calendar/recurrence";

/**
 * A stand-in for the Google Calendar API that keeps state: versions, sync
 * tokens, single dates of a series, revoked access. It follows the documented
 * behaviour, but passing against it says nothing about a real account.
 */
type Row = Record<string, unknown> & { id: string; etag: string; status: string; revision: number };

export class FakeGoogleCalendar {
  events = new Map<string, Row>();
  revision = 1;
  revoked = false;
  tokenExpired = false;
  dropSyncTokens = false;
  offline = false;
  requests: string[] = [];

  install(mail: string) {
    vi.stubGlobal("fetch", async (input: string | URL, init: RequestInit = {}) => {
      const url = new URL(input);
      this.requests.push(`${init.method ?? "GET"} ${url.pathname}`);
      if (this.offline) throw new TypeError("network down");
      const [status, body] = this.answer(url, init, mail);
      return new Response(status === 204 ? null : JSON.stringify(body), { status });
    });
  }

  /** A change made in Google itself. */
  put(id: string, change: Record<string, unknown>) {
    this.revision += 1;
    const row = { status: "confirmed", ...this.events.get(id), ...change, id, etag: `"${this.revision}"`, revision: this.revision } as Row;
    this.events.set(id, row);
    return row;
  }

  private dates(row: Row): Row[] {
    const rule = (row.recurrence as string[] | undefined)?.[0];
    if (!rule) return [row];
    const start = row.start as { dateTime: string; timeZone: string };
    const startUtc = new Date(start.dateTime);
    const endUtc = new Date((row.end as { dateTime: string }).dateTime);
    const series = { startUtc, endUtc, timeZone: start.timeZone, recurrence: parseRrule(rule, start.timeZone)! };
    return expandSeries(series, startUtc, new Date(startUtc.getTime() + 60 * 86_400_000)).flatMap((date) => {
      const id = `${row.id}_${date.startUtc.toISOString().replace(/[-:]|\.\d{3}/g, "")}`;
      if (this.events.has(id)) return []; // changed on its own
      return [
        {
          ...row,
          id,
          recurrence: undefined,
          recurringEventId: row.id,
          originalStartTime: { dateTime: date.startUtc.toISOString() },
          start: { dateTime: date.startUtc.toISOString(), timeZone: start.timeZone },
          end: { dateTime: new Date(date.startUtc.getTime() + date.durationMs).toISOString() },
        },
      ];
    });
  }

  private find(id: string): Row | undefined {
    const stored = this.events.get(id);
    if (stored) return stored;
    const master = this.events.get(id.split("_")[0]!);
    return master && this.dates(master).find((row) => row.id === id);
  }

  private answer(url: URL, init: RequestInit, mail: string): [number, unknown] {
    const method = init.method ?? "GET";
    if (url.hostname === "oauth2.googleapis.com") {
      if (url.pathname === "/revoke") return [200, {}];
      if (this.revoked) return [400, { error: "invalid_grant" }];
      this.tokenExpired = false;
      return [200, { access_token: "fresh", expires_in: 3600, token_type: "Bearer" }];
    }
    if (this.revoked || this.tokenExpired) return [401, {}];
    if (url.pathname.endsWith("/calendarList")) {
      return [200, { items: [{ id: mail, summary: "Work", primary: true, accessRole: "owner", timeZone: "Africa/Lagos" }] }];
    }
    const [, id, instances] = /\/events(?:\/([^/]+))?(\/instances)?$/.exec(url.pathname) ?? [];
    const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
    const live = (row: Row) => row.status !== "cancelled";
    if (!id) {
      if (method === "POST") {
        if (this.events.has(String(body.id))) return [409, {}];
        return [200, this.put(String(body.id), { organizer: { email: mail, self: true }, ...body })];
      }
      const token = url.searchParams.get("syncToken");
      if (token && this.dropSyncTokens) {
        this.dropSyncTokens = false;
        return [410, {}];
      }
      const rows = [...this.events.values()].filter((row) => (token ? row.revision > Number(token) : live(row)));
      return [200, { timeZone: "Africa/Lagos", items: rows.flatMap((row) => this.dates(row)), nextSyncToken: String(this.revision) }];
    }
    const row = this.find(decodeURIComponent(id));
    if (!row) return [404, {}];
    if (instances) {
      const changed = [...this.events.values()].filter((item) => item.recurringEventId === row.id && live(item));
      return [200, { timeZone: "Africa/Lagos", items: [...this.dates(row), ...changed] }];
    }
    if (method === "GET") return [200, row];
    const match = (init.headers as Record<string, string>)["If-Match"];
    if (match && match !== row.etag) return [412, {}];
    if (method === "DELETE") {
      if (!live(row)) return [410, {}];
      this.put(row.id, { ...row, status: "cancelled" });
      return [204, null];
    }
    return [200, this.put(row.id, { ...row, ...body })];
  }
}
