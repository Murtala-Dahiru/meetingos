/**
 * Google Calendar adapter — complete OAuth 2.0 + Calendar v3 REST
 * implementation (calendar list, events with incremental syncToken, create,
 * update, delete, token refresh, Retry-After handling). BLOCKED on
 * credentials: requires GOOGLE_CALENDAR_CLIENT_ID and
 * GOOGLE_CALENDAR_CLIENT_SECRET (redirect origin must be registered).
 * Until they exist, `configured()` reports false and the connect flow
 * surfaces this exact blocker — nothing pretends to be connected.
 */

import type { AdapterContext, CalendarAdapter, ExternalEvent } from "./types";
import { ProviderNotConfiguredError } from "./types";

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://www.googleapis.com/calendar/v3";

export const GOOGLE_CALENDAR_SCOPES = [
  "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/calendar.readonly",
  "https://www.googleapis.com/auth/userinfo.email",
];

function credentials() {
  const clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function googleRedirectOrigin(requestUrl: string): string {
  return new URL(requestUrl).origin;
}

async function fetchJson<T>(url: string, init: RequestInit, attempts = 3): Promise<T> {
  let lastError = new Error("Google API request failed");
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
        throw new Error((body as { error?: { message?: string } }).error?.message ?? `Google API ${response.status}`);
      }
      return body as T;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error));
      if (error instanceof ProviderNotConfiguredError) throw error;
      // Non-network errors (API error messages) fail immediately.
      if (String(lastError.message).startsWith("Google API")) throw lastError;
    }
  }
  throw lastError;
}

/** Refreshes the access token when possible; returns a bearer token. */
async function accessToken(ctx: AdapterContext): Promise<string> {
  if (!ctx.refreshToken) throw new Error("Reconnect Google Calendar — no refresh token.");
  const creds = credentials();
  if (!creds) throw new ProviderNotConfiguredError("Google Calendar credentials are not configured.");
  const token = await fetchJson<{ access_token: string }>(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: creds.clientId,
      client_secret: creds.clientSecret,
      refresh_token: ctx.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  return token.access_token;
}

function parseInstant(value: { dateTime?: string; date?: string; timeZone?: string }): {
  utc: Date;
  allDay: boolean;
  timeZone: string;
} {
  if (value.dateTime) {
    return { utc: new Date(value.dateTime), allDay: false, timeZone: value.timeZone ?? "UTC" };
  }
  return { utc: new Date(`${value.date}T00:00:00Z`), allDay: true, timeZone: "UTC" };
}

export const googleCalendarAdapter: CalendarAdapter = {
  id: "google",

  configured() {
    return credentials() !== null;
  },
  configurationHelp() {
    return "Requires GOOGLE_CALENDAR_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_SECRET (Calendar v3 API, redirect URI /api/calendar/oauth/google/callback).";
  },
  oauthStartUrl(state) {
    const creds = credentials();
    if (!creds) return null;
    const params = new URLSearchParams({
      client_id: creds.clientId,
      redirect_uri: `${process.env.APP_URL ?? ""}/api/calendar/oauth/google/callback`,
      response_type: "code",
      scope: GOOGLE_CALENDAR_SCOPES.join(" "),
      access_type: "offline",
      prompt: "consent",
      state,
    });
    return `${AUTH_URL}?${params.toString()}`;
  },

  async listCalendars(ctx) {
    const token = await accessToken(ctx);
    const data = await fetchJson<{ items: { id: string; summary: string; primary?: boolean; accessRole?: string }[] }>(
      `${API}/users/me/calendarList?minAccessRole=writer`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    return (data.items ?? []).map((item) => ({
      externalCalendarId: item.id,
      displayName: item.summary,
      isPrimary: Boolean(item.primary),
      isWritable: true,
    }));
  },

  async listEvents(ctx, calendarExternalId, rangeStart, rangeEnd, cursor) {
    const token = await accessToken(ctx);
    const params = new URLSearchParams({
      singleEvents: "true", // provider expands series — concrete rows, idempotent
      orderBy: "startTime",
      timeMin: rangeStart.toISOString(),
      timeMax: rangeEnd.toISOString(),
      maxResults: "250",
    });
    if (cursor) params.set("syncToken", cursor);
    const data = await fetchJson<{
      items?: {
        id: string;
        status: string;
        summary?: string;
        description?: string;
        location?: string;
        start: { dateTime?: string; date?: string; timeZone?: string };
        end: { dateTime?: string; date?: string; timeZone?: string };
        transparency?: string;
        attendees?: { email: string; displayName?: string; responseStatus?: string; organizer?: boolean }[];
        updated: string;
      }[];
      nextSyncToken?: string;
      nextPageToken?: string;
    }>(
      `${API}/calendars/${encodeURIComponent(calendarExternalId)}/events?${params.toString()}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );

    const events: ExternalEvent[] = (data.items ?? [])
      .filter((item) => item.start)
      .map((item) => {
        const start = parseInstant(item.start);
        const end = parseInstant(item.end);
        return {
          providerEventId: item.id,
          calendarExternalId,
          title: item.summary ?? "(untitled)",
          description: item.description ?? "",
          location: item.location ?? "",
          startUtc: start.utc,
          endUtc: end.utc,
          isAllDay: start.allDay,
          timeZone: start.timeZone,
          status: item.status === "cancelled" ? "cancelled" : "confirmed",
          showAsBusy: item.transparency !== "transparent",
          participants: (item.attendees ?? [])
            .filter((attendee) => !attendee.organizer)
            .map((attendee) => ({
              emailAddress: attendee.email,
              name: attendee.displayName ?? attendee.email,
              rsvp:
                attendee.responseStatus === "accepted"
                  ? ("accepted" as const)
                  : attendee.responseStatus === "declined"
                    ? ("declined" as const)
                    : attendee.responseStatus === "tentative"
                      ? ("tentative" as const)
                      : attendee.responseStatus === "needsAction"
                        ? ("pending" as const)
                        : ("unknown" as const),
            })),
          updatedAt: new Date(item.updated),
        };
      });

    return { events, nextCursor: data.nextSyncToken ?? null };
  },

  async createEvent(ctx, calendarExternalId, draft) {
    const token = await accessToken(ctx);
    const data = await fetchJson<{ id: string }>(
      `${API}/calendars/${encodeURIComponent(calendarExternalId)}/events`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: draft.title,
          description: draft.description,
          location: draft.location,
          start: { dateTime: draft.startUtc.toISOString(), timeZone: draft.timeZone },
          end: { dateTime: draft.endUtc.toISOString(), timeZone: draft.timeZone },
          attendees: draft.participants.map((participant) => ({ email: participant.emailAddress })),
        }),
      },
    );
    return { providerEventId: data.id };
  },

  async updateEvent(ctx, calendarExternalId, providerEventId, draft) {
    const token = await accessToken(ctx);
    await fetchJson(
      `${API}/calendars/${encodeURIComponent(calendarExternalId)}/events/${encodeURIComponent(providerEventId)}`,
      {
        method: "PATCH",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          summary: draft.title,
          description: draft.description,
          location: draft.location,
          start: { dateTime: draft.startUtc.toISOString(), timeZone: draft.timeZone },
          end: { dateTime: draft.endUtc.toISOString(), timeZone: draft.timeZone },
        }),
      },
    );
  },

  async deleteEvent(ctx, calendarExternalId, providerEventId) {
    const token = await accessToken(ctx);
    await fetchJson(
      `${API}/calendars/${encodeURIComponent(calendarExternalId)}/events/${encodeURIComponent(providerEventId)}`,
      { method: "DELETE", headers: { Authorization: `Bearer ${token}` } },
    );
  },
};
