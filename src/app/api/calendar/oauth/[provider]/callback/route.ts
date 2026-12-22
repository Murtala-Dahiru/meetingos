import { NextResponse } from "next/server";
import { randomKey } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { getCalendarAdapter } from "@/lib/server/calendar/providers/registry";
import { storeCalendarTokens, syncCalendarAccount } from "@/lib/server/calendar/sync";
import { writeAudit } from "@/lib/server/audit";
import { getSessionUser } from "@/lib/server/session";

/**
 * OAuth callback for Google/Outlook Calendar. The full authorization-code
 * exchange is implemented; when credentials are missing the provider is
 * honestly reported as blocked (the connect screen shows the same blocker
 * before ever navigating here).
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ provider: string }> },
) {
  const { provider } = await context.params;
  if (provider !== "google" && provider !== "outlook") {
    return NextResponse.json({ ok: false, message: "Unknown provider." }, { status: 404 });
  }

  const url = new URL(request.url);
  const error = url.searchParams.get("error");
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  if (error) {
    return NextResponse.redirect(new URL(`/calendar?connect=denied&provider=${provider}`, url.origin));
  }

  const user = await getSessionUser();
  if (!user || !state || state.length < 16) {
    return NextResponse.redirect(new URL("/calendar?connect=expired", url.origin));
  }

  // The state token must match the user's pending connect request.
  const pending = await prisma.calendarAccount.findFirst({
    where: { userId: user.id, provider, status: "needs-reconnect", lastSyncError: `oauth-state:${state}` },
  });
  if (!pending) {
    return NextResponse.redirect(new URL("/calendar?connect=expired", url.origin));
  }

  const adapter = getCalendarAdapter(provider);
  if (!adapter.configured() || !code) {
    await prisma.calendarAccount.deleteMany({ where: { id: pending.id } });
    return NextResponse.redirect(
      new URL(`/calendar?connect=blocked&provider=${provider}`, url.origin),
    );
  }

  try {
    const redirectUri = `${url.origin}/api/calendar/oauth/${provider}/callback`;
    let tokenResponse: Response;
    if (provider === "google") {
      tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: process.env.GOOGLE_CALENDAR_CLIENT_ID!,
          client_secret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET!,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
        }),
      });
    } else {
      tokenResponse = await fetch("https://login.microsoftonline.com/common/oauth2/v2.0/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          code,
          client_id: process.env.OUTLOOK_CALENDAR_CLIENT_ID!,
          client_secret: process.env.OUTLOOK_CALENDAR_CLIENT_SECRET!,
          redirect_uri: redirectUri,
          grant_type: "authorization_code",
          scope: "offline_access openid email profile Calendars.ReadWrite",
        }),
      });
    }
    const tokens = (await tokenResponse.json()) as {
      access_token?: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
      error_description?: string;
    };
    if (!tokenResponse.ok || !tokens.access_token) {
      throw new Error(tokens.error_description ?? "Token exchange failed");
    }

    await storeCalendarTokens(pending.id, {
      accessToken: tokens.access_token,
      refreshToken: tokens.refresh_token ?? null,
      expiresAt: tokens.expires_in ? new Date(Date.now() + tokens.expires_in * 1000) : undefined,
      scopes: tokens.scope ?? "",
    });
    const sync = await syncCalendarAccount(user.id, pending.id, "initial");
    await writeAudit({
      userId: user.id,
      action: "calendar.account.connect",
      targetType: "calendarAccount",
      targetId: pending.id,
      metadata: { provider, synced: sync.ok ? sync.data.upserted : 0 },
    });
    return NextResponse.redirect(
      new URL(`/calendar?connect=connected&provider=${provider}`, url.origin),
    );
  } catch (tokenError) {
    const message = tokenError instanceof Error ? tokenError.message.slice(0, 200) : "OAuth failed";
    await prisma.calendarAccount.update({
      where: { id: pending.id },
      data: { status: "error", lastSyncError: message },
    });
    return NextResponse.redirect(new URL(`/calendar?connect=failed&provider=${provider}`, url.origin));
  }
}

/** The start action creates the pending account row + state before redirecting. */
export async function POST(
  _request: Request,
  context: { params: Promise<{ provider: string }> },
) {
  const { provider } = await context.params;
  if (provider !== "google" && provider !== "outlook") {
    return NextResponse.json({ ok: false, message: "Unknown provider." }, { status: 404 });
  }
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });

  const adapter = getCalendarAdapter(provider);
  if (!adapter.configured()) {
    return NextResponse.json({ ok: false, code: "blocked", message: adapter.configurationHelp() }, { status: 503 });
  }

  const state = randomKey(16);
  const startUrl = adapter.oauthStartUrl(state);
  if (!startUrl) {
    return NextResponse.json({ ok: false, message: "Authorization is unavailable for this provider." }, { status: 503 });
  }

  // Upsert the pending account row; the callback matches the state value.
  const externalAccountId = `pending-${state.slice(0, 8)}`;
  await prisma.calendarAccount.upsert({
    where: { userId_provider_externalAccountId: { userId: user.id, provider, externalAccountId } },
    create: {
      userId: user.id,
      provider,
      externalAccountId,
      emailAddress: user.email,
      displayName: provider === "google" ? "Google Calendar" : "Outlook Calendar",
      status: "needs-reconnect",
      lastSyncError: `oauth-state:${state}`,
    },
    update: { status: "needs-reconnect", lastSyncError: `oauth-state:${state}` },
  });

  return NextResponse.json({ ok: true, url: startUrl });
}
