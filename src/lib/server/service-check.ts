import { RoomServiceClient } from "livekit-server-sdk";
import { OAUTH, redirectUri, type OAuthProviderId } from "@/lib/server/inbox/providers/oauth";

/**
 * Asks each outside service whether it accepts this server's settings, so
 * that "configured" is not mistaken for "working". Used by
 * /api/health/services, which needs the CRON_SECRET.
 *
 * Nothing is sent, stored or changed at a service, except for one empty video
 * room that is closed at once. Answers name settings, never their values.
 */

export type ServiceState =
  /** The service accepted our credentials just now. */
  | "accepted"
  /** Set, but refused or unreachable. */
  | "failing"
  /** Set, and nothing that could be asked. */
  | "set"
  | "missing";

export interface ServiceReport {
  service: string;
  state: ServiceState;
  missing?: string[];
  detail?: string;
  /** To register at the provider, exactly like this. */
  addresses?: string[];
}

type Env = Record<string, string | undefined>;
const TIMEOUT_MS = 10_000;
const LOCAL = /\/\/(localhost|127\.0\.0\.1|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

const missingOf = (env: Env, names: string[]) => names.filter((name) => !env[name]);

async function video(env: Env, site: string): Promise<ServiceReport> {
  const report = { service: "Video (LiveKit)", addresses: [`${site}/api/meetings/livekit-webhook`] };
  const missing = missingOf(env, ["LIVEKIT_URL", "LIVEKIT_API_KEY", "LIVEKIT_API_SECRET"]);
  if (missing.length) return { ...report, state: "missing", missing, detail: "Nobody can join a call. A local LIVEKIT_URL counts as none on Vercel." };
  const url = env.LIVEKIT_URL!.trim();
  // A site on the same computer may well use a video server there.
  if (LOCAL.test(url) && !LOCAL.test(site)) return { ...report, state: "failing", detail: "LIVEKIT_URL is an address inside a private network. Nobody outside can join." };
  if (site.startsWith("https:") && !/^(wss|https):/.test(url)) return { ...report, state: "failing", detail: "LIVEKIT_URL must begin with wss://, or browsers refuse the connection." };
  const client = new RoomServiceClient(url.replace(/^ws/, "http"), env.LIVEKIT_API_KEY!.trim(), env.LIVEKIT_API_SECRET!.trim(), { requestTimeout: TIMEOUT_MS / 1000 });
  const room = `check_${Date.now()}`;
  try {
    await client.createRoom({ name: room, emptyTimeout: 10 });
    await client.deleteRoom(room).catch(() => undefined);
    return { ...report, state: "accepted", detail: "A room could be opened and closed. Sound and picture need a call between two people to prove." };
  } catch (error) {
    const text = error instanceof Error ? error.message : "";
    const refused = /401|403|unauth|invalid token|permission/i.test(text);
    return { ...report, state: "failing", detail: refused ? "LiveKit refused LIVEKIT_API_KEY and LIVEKIT_API_SECRET. They must belong to the project in LIVEKIT_URL." : "LIVEKIT_URL didn't answer." };
  }
}

/**
 * Redeems a code that can't exist. A provider that knows the app says the code
 * is wrong; one that doesn't says the app is.
 */
async function oauthApp(name: string, provider: OAuthProviderId, prefix: string, fallback?: string): Promise<ServiceReport> {
  const config = OAUTH[provider];
  const addresses = [redirectUri(provider)];
  const credentials = config.credentials();
  if (!credentials) return { service: name, state: "missing", addresses, missing: [`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`], ...(fallback ? { detail: `Or ${fallback}_CLIENT_ID and ${fallback}_CLIENT_SECRET.` } : {}) };
  const basic = config.family === "zoom";
  try {
    const response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        ...(basic ? { Authorization: `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}` } : {}),
      },
      body: new URLSearchParams({
        ...(basic ? {} : { client_id: credentials.clientId, client_secret: credentials.clientSecret }),
        grant_type: "authorization_code",
        code: "meetingos-settings-check",
        redirect_uri: redirectUri(provider),
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const { error = "" } = (await response.json().catch(() => ({}))) as { error?: string };
    // Microsoft looks at the code before the secret, so its answer proves less.
    if (error === "invalid_grant") return { service: name, addresses, state: config.family === "microsoft" ? "set" : "accepted", detail: config.family === "microsoft" ? "Microsoft knows the app. Whether the secret is right shows when the first account is connected." : "The provider knows this app. Connecting an account also needs the address below to be registered." };
    if (error === "redirect_uri_mismatch") return { service: name, addresses, state: "failing", detail: "The address below isn't registered for this app." };
    return { service: name, addresses, state: "failing", detail: `The provider refused ${prefix}_CLIENT_ID or ${prefix}_CLIENT_SECRET (${/^[a-z_]{1,40}$/.test(error) ? error : response.status}).` };
  } catch {
    return { service: name, addresses, state: "failing", detail: "The provider didn't answer." };
  }
}

async function mail(env: Env): Promise<ServiceReport> {
  const service = "MeetingOS's own mail (Resend)";
  const missing = missingOf(env, ["MAIL_API_KEY", "MAIL_FROM"]);
  if (missing.length) return { service, state: "missing", missing, detail: "Invitations have to be shared as links." };
  try {
    const response = await fetch("https://api.resend.com/domains", { headers: { Authorization: `Bearer ${env.MAIL_API_KEY}` }, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = (await response.json().catch(() => ({}))) as { name?: string; data?: { name: string; status: string }[] };
    // A key that may only send is the better choice, and can't list domains.
    if (body.name === "restricted_api_key") return { service, state: "accepted", detail: "The key is valid and may only send. Whether the domain is verified shows with the first message." };
    if (!response.ok) return { service, state: "failing", detail: "Resend refused MAIL_API_KEY." };
    const domain = /@([^>\s]+)/.exec(env.MAIL_FROM!)?.[1]?.toLowerCase();
    const verified = body.data?.some((item) => item.name === domain && item.status === "verified");
    return verified ? { service, state: "accepted" } : { service, state: "failing", detail: "The domain of MAIL_FROM isn't verified at Resend." };
  } catch {
    return { service, state: "failing", detail: "Resend didn't answer." };
  }
}

/** Only whether the settings are there: these can't be asked without using them. */
function present(env: Env, service: string, names: string[], detail: string): ServiceReport {
  const missing = missingOf(env, names);
  return missing.length ? { service, state: "missing", missing, detail } : { service, state: "set" };
}

export async function checkServices(env: Env = process.env): Promise<ServiceReport[]> {
  const site = (env.APP_URL ?? "").replace(/\/$/, "");
  return Promise.all([
    video(env, site),
    oauthApp("Gmail", "gmail", "GMAIL"),
    oauthApp("Outlook mail", "outlook", "OUTLOOK"),
    oauthApp("Google Calendar", "google-calendar", "GOOGLE_CALENDAR", "GMAIL"),
    oauthApp("Outlook Calendar", "outlook-calendar", "OUTLOOK_CALENDAR", "OUTLOOK"),
    oauthApp("Google Contacts", "google-contacts", "GOOGLE_CONTACTS", "GMAIL"),
    oauthApp("Outlook contacts", "outlook-contacts", "OUTLOOK_CONTACTS", "OUTLOOK"),
    oauthApp("Zoom", "zoom", "ZOOM"),
    mail(env),
    present(env, "Gmail push", ["GMAIL_PUBSUB_TOPIC", "GMAIL_PUSH_AUDIENCE", "GMAIL_PUSH_SERVICE_ACCOUNT"], "Optional. Without it, new Gmail arrives within about two minutes."),
    present(env, "AI", ["AI_BASE_URL", "AI_API_KEY"], "Summaries, answers and writing help are off."),
    present(env, "Browser notifications", ["VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"], "No notifications while MeetingOS is closed."),
    present(env, "Error alarm", ["ALERT_WEBHOOK_URL"], "Errors are only in Vercel's log."),
    present(env, "Support address", ["SUPPORT_EMAIL"], "The support page names no way to reach you."),
  ]);
}
