/**
 * Microsoft Outlook Calendar adapter — complete Microsoft Graph v1.0
 * implementation (calendar list, event sync via delta links, create, update,
 * delete, token refresh, Retry-After handling). BLOCKED on credentials:
 * requires OUTLOOK_CALENDAR_CLIENT_ID and OUTLOOK_CALENDAR_CLIENT_SECRET
 * (delegated Calendars.ReadWrite). Until they exist, `configured()` reports
 * false and the connect flow surfaces the exact blocker.
 */

import type { AdapterContext, CalendarAdapter, ExternalEvent } from "./types";
import { ProviderNotConfiguredError } from "./types";

const AUTH_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const TOKEN_URL = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const GRAPH = "https://graph.microsoft.com/v1.0";

export const OUTLOOK_CALENDAR_SCOPES = [
  "offline_access",
  "openid",
  "email",
  "profile",
  "Calendars.ReadWrite",
];

function credentials() {
  const clientId = process.env.OUTLOOK_CALENDAR_CLIENT_ID;
  const clientSecret = process.env.OUTLOOK_CALENDAR_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

async function fetchJson<T>(url: string, init: RequestInit, attempts = 3): Promise<T> {
  let lastError = new Error("Microsoft Graph request failed");
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    try {
      const response = await fetch(url, init);
      if (response.status === 429 || response.status >= 500) {
        const retryAfter = Number(response.headers.get("retry-after") ?? "1");
        await new Promise((resolve) => setTimeout(resolve, Math.min(retryAfter, 8) * 1000));
        continue;
      }
      const text = await response.text();
      const body = text ? JSON.parse(text) : {};
      if (!response.ok) {
        throw new Error(
          (body as { error?: { message?: string } }).error?.message ?? `Graph API ${response.status}`,
        );
      }
      return body as T;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (error instanceof ProviderNotConfiguredError) throw error;
      if (String(lastError.message).startsWith("Graph API")) throw lastError;
    }
  }
  throw lastError;
}

async function accessToken(ctx: AdapterContext): Promise<string> {
  if (!ctx.refreshToken) throw new Error("Reconnect Outlook Calendar — no refresh token.");
  const creds = credentials();
  if (!creds) throw new ProviderNotConfiguredError("Outlook Calendar credentials are not configured.");
  const token = await fetchJson<{ access_token: string }>(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: ctx.refreshToken,
      grant_type: "refresh_token",
      scopes: OUTLOOK_CALENDAR_SCOPES.join(" "),
    }),
  });
  return token.access_token;
}

function parseDateTime(value: string): Date {
  // Graph returns "2027-03-08T09:00:00.0000000" (no offset) for floating
  // events, or full ISO with offset otherwise.
  return new Date(value.length === 27 ? `${value.slice(0, 23)}Z` : value);
}

export const outlookCalendarAdapter: CalendarAdapter = {
  id: "outlook",

  configured() {
    return credentials() !== null;
  },
  configurationHelp() {
    return "Requires OUTLOOK_CALENDAR_CLIENT_ID and OUTLOOK_CALENDAR_CLIENT_SECRET (Microsoft Graph, delegated Calendars.ReadWrite, redirect URI /api/calendar/oauth/outlook/callback).";
  },
  oauthStartUrl(state) {
    const creds = credentials();
    if (!creds) return null;
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: `${process.env.APP_URL ?? ""}/api/calendar/oauth/outlook/callback`,
      response_type: "code",
      scope: OUTLOOK_CALENDAR_SCOPES.join(" "),
      response_mode: "query",
      state,
    });
    return `${AUTH_URL}?${params.toString()}`;
  },

  async listCalendars(ctx) {
    const token = await accessToken(ctx);
    const data = await fetchJson<{ value: { id: string; name: string; isDefaultCalendar?: boolean }[] }>(
      `${GRAPH}/me/calendars`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return (data.value ?? []).map((item) => ({
      externalCalendarId: item.id,
      displayName: item.name,
      isPrimary: Boolean(item.isDefaultCalendar),
      isWritable: true,
    }));
  },

  async listEvents(ctx, calendarExternalId, rangeStart, rangeEnd, cursor) {
    const token = await accessToken(ctx);
    const url = cursor
      ? `${GRAPH}/me/calendars/${encodeURIComponent(calendarExternalId)}/events/delta?$deltaToken=${encodeURIComponent(cursor)}`
      : `${GRAPH}/me/calendars/${encodeURIComponent(calendarExternalId)}/calendarview?startDateTime=${rangeStart.toISOString()}&endDateTime=${rangeEnd.toISOString()}&$top=100`;
    const data = await fetchJson<{
      value?: {
        id: string;
        "@removed"?: { reason: string };
        subject?: string;
        bodyPreview?: string;
        location?: { displayName?: string };
        start?: { dateTime: string; timeZone: string };
        end?: { dateTime: string; timeZone: string };
        showAs?: string;
        isAllDay?: boolean;
        attendees?: {
          emailAddress: { address: string; name?: string };
          status?: { response?: string };
        }[];
        lastModifiedDateTime?: string;
      }[];
      "@odata.deltaLink"?: string;
      "@odata.nextLink"?: string;
    }>(url, { headers: { Authorization: `Bearer ${token}`, Prefer: "outlook.body-content-type=text" } });

    const events: ExternalEvent[] = (data.value ?? []).map((item) => {
      const removed = Boolean(item["@removed"]);
      const startUtc = item.start ? parseDateTime(item.start.dateTime) : new Date();
      const endUtc = item.end ? parseDateTime(item.end.dateTime) : new Date();
      return {
        providerEventId: item.id,
        calendarExternalId,
        title: item.subject ?? "(untitled)",
        description: item.bodyPreview ?? "",
        location: item.location?.displayName ?? "",
        startUtc,
        endUtc,
        isAllDay: Boolean(item.isAllDay),
        timeZone: item.start?.timeZone === "UTC" ? "UTC" : (item.start?.timeZone ?? "UTC"),
        status: removed ? "cancelled" : "confirmed",
        showAsBusy: item.showAs !== "free",
        participants: (item.attendees ?? []).map((attendee) => ({
          emailAddress: attendee.emailAddress.address,
          name: attendee.emailAddress.name ?? attendee.emailAddress.address,
          rsvp:
            attendee.status?.response === "accepted"
              ? ("accepted" as const)
              : attendee.status?.response === "declined"
                ? ("declined" as const)
                : attendee.status?.response === "tentativelyAccepted"
                  ? ("tentative" as const)
                  : attendee.status?.response === "notResponded"
                    ? ("pending" as const)
                    : ("unknown" as const),
        })),
        updatedAt: item.lastModifiedDateTime ? new Date(item.lastModifiedDateTime) : new Date(),
      };
    });

    return { events, nextCursor: data["@odata.deltaLink"]?.split("$deltaToken=")[1] ?? null };
  },

  async createEvent(ctx, calendarExternalId, draft) {
    const token = await accessToken(ctx);
    const data = await fetchJson<{ id: string }>(
      `${GRAPH}/me/calendars/${encodeURIComponent(calendarExternalId)}/events`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: draft.title,
          body: { contentType: "text", content: draft.description },
          location: draft.location ? { displayName: draft.location } : undefined,
          start: { dateTime: draft.startUtc.toISOString(), timeZone: "UTC" },
          end: { dateTime: draft.endUtc.toISOString(), timeZone: "UTC" },
          attendees: draft.participants.map((participant) => ({
            emailAddress: { address: participant.emailAddress, name: participant.name },
          })),
        }),
      },
    );
    return { providerEventId: data.id };
  },

  async updateEvent(ctx, calendarExternalId, providerEventId, draft) {
    const token = await accessToken(ctx);
    await fetchJson(
      `${GRAPH}/me/calendars/${encodeURIComponent(calendarExternalId)}/events/${encodeURIComponent(providerEventId)}`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          subject: draft.title,
          body: { contentType: "text", content: draft.description },
          location: draft.location ? { displayName: draft.location } : undefined,
          start: { dateTime: draft.startUtc.toISOString(), timeZone: "UTC" },
          end: { dateTime: draft.endUtc.toISOString(), timeZone: "UTC" },
        }),
      },
    );
  },

  async deleteEvent(ctx, calendarExternalId, providerEventId) {
    const token = await accessToken(ctx);
    await fetchJson(
      `${GRAPH}/me/calendars/${encodeURIComponent(calendarExternalId)}/events/${encodeURIComponent(providerEventId)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
  },
};
