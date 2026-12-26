import { createHash, randomBytes } from "node:crypto";
import { prisma } from "@/lib/server/db";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { ProviderError } from "@/lib/server/inbox/providers/errors";

/**
 * OAuth 2.0 authorization-code flow with PKCE for mail and calendar accounts
 * at Google and Microsoft, and for video accounts at Zoom (which documents PKCE
 * for public clients only, so there the client secret does that job). Mail and calendar are separate grants: connecting
 * one never widens the other.
 *
 * - The state value is random, stored only as a hash, bound to the signed-in
 *   user, expires after ten minutes, and can be used once.
 * - The redirect address comes from APP_URL, never from request headers.
 * - Scopes are the minimum for reading, organizing and sending mail. Neither
 *   provider is asked for permanent-delete access.
 */

export type MailOAuthId = "gmail" | "outlook";
export type CalendarOAuthId = "google-calendar" | "outlook-calendar";
export type VideoOAuthId = "zoom";
export type ContactsOAuthId = "google-contacts" | "outlook-contacts";
export type OAuthProviderId = MailOAuthId | CalendarOAuthId | VideoOAuthId | ContactsOAuthId;

/** Mailbox providers only; calendar connections have their own routes. */
export function isOAuthProvider(value: string): value is MailOAuthId {
  return value === "gmail" || value === "outlook";
}

interface ProviderOAuthConfig {
  label: string;
  family: "google" | "microsoft" | "zoom";
  callbackPath: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  /** Without these the connection can't work and is refused. */
  requiredScopes: string[];
  extraParams: Record<string, string>;
  credentials: () => { clientId: string; clientSecret: string } | null;
}

/** The first prefix with both values. Calendars can share the mail app's registration. */
function fromEnv(...prefixes: string[]) {
  for (const prefix of prefixes) {
    const clientId = process.env[`${prefix}_CLIENT_ID`];
    const clientSecret = process.env[`${prefix}_CLIENT_SECRET`];
    if (clientId && clientSecret) return { clientId, clientSecret };
  }
  return null;
}

const GOOGLE = {
  family: "google" as const,
  authorizeUrl: "https://accounts.google.com/o/oauth2/v2/auth",
  tokenUrl: "https://oauth2.googleapis.com/token",
  extraParams: { access_type: "offline", prompt: "consent select_account" },
};
const MICROSOFT = {
  family: "microsoft" as const,
  authorizeUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
  tokenUrl: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
  extraParams: { prompt: "select_account", response_mode: "query" },
};

export const OAUTH: Record<OAuthProviderId, ProviderOAuthConfig> = {
  gmail: {
    ...GOOGLE,
    label: "Gmail",
    callbackPath: "/api/inbox/oauth/gmail/callback",
    scopes: ["openid", "email", "profile", "https://www.googleapis.com/auth/gmail.modify"],
    requiredScopes: ["https://www.googleapis.com/auth/gmail.modify"],
    credentials: () => fromEnv("GMAIL"),
  },
  outlook: {
    ...MICROSOFT,
    label: "Outlook",
    callbackPath: "/api/inbox/oauth/outlook/callback",
    scopes: ["offline_access", "openid", "email", "profile", "User.Read", "Mail.ReadWrite", "Mail.Send"],
    requiredScopes: ["Mail.ReadWrite", "Mail.Send"],
    credentials: () => fromEnv("OUTLOOK"),
  },
  "google-calendar": {
    ...GOOGLE,
    label: "Google Calendar",
    callbackPath: "/api/calendar/oauth/google/callback",
    scopes: [
      "openid",
      "email",
      "profile",
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ],
    requiredScopes: [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ],
    credentials: () => fromEnv("GOOGLE_CALENDAR", "GMAIL"),
  },
  "outlook-calendar": {
    ...MICROSOFT,
    label: "Outlook Calendar",
    callbackPath: "/api/calendar/oauth/outlook/callback",
    scopes: ["offline_access", "openid", "email", "profile", "User.Read", "Calendars.ReadWrite"],
    requiredScopes: ["Calendars.ReadWrite"],
    credentials: () => fromEnv("OUTLOOK_CALENDAR", "OUTLOOK"),
  },
  "google-contacts": {
    ...GOOGLE,
    label: "Google Contacts",
    callbackPath: "/api/people/address-books/google/callback",
    scopes: ["openid", "email", "profile", "https://www.googleapis.com/auth/contacts.readonly"],
    requiredScopes: ["https://www.googleapis.com/auth/contacts.readonly"],
    credentials: () => fromEnv("GOOGLE_CONTACTS", "GMAIL"),
  },
  "outlook-contacts": {
    ...MICROSOFT,
    label: "Outlook contacts",
    callbackPath: "/api/people/address-books/outlook/callback",
    scopes: ["offline_access", "openid", "email", "profile", "User.Read", "Contacts.Read"],
    requiredScopes: ["Contacts.Read"],
    credentials: () => fromEnv("OUTLOOK_CONTACTS", "OUTLOOK"),
  },
  zoom: {
    family: "zoom",
    label: "Zoom",
    callbackPath: "/api/conferencing/zoom/callback",
    authorizeUrl: "https://zoom.us/oauth/authorize",
    tokenUrl: "https://zoom.us/oauth/token",
    extraParams: {},
    // Zoom takes the scopes from the app's registration, not from the request.
    scopes: [],
    requiredScopes: ["meeting:write:meeting", "meeting:update:meeting", "meeting:delete:meeting"],
    credentials: () => fromEnv("ZOOM"),
  },
};

export function oauthConfigured(provider: OAuthProviderId): boolean {
  return OAUTH[provider].credentials() !== null && Boolean(process.env.APP_URL);
}

export function redirectUri(provider: OAuthProviderId): string {
  const base = process.env.APP_URL;
  if (!base) throw new ProviderError("rejected", "APP_URL is not configured");
  return new URL(OAUTH[provider].callbackPath, base).toString();
}

const STATE_TTL_MS = 10 * 60_000;
const sha256 = (value: string) => createHash("sha256").update(value).digest();

export async function startAuthorization(
  userId: string,
  provider: OAuthProviderId,
  reconnect: { accountId: string; emailAddress: string } | null,
): Promise<string> {
  const config = OAUTH[provider];
  const credentials = config.credentials();
  if (!credentials) throw new ProviderError("rejected", `${config.label} is not configured`);

  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  await prisma.oAuthState.deleteMany({ where: { expiresAt: { lt: new Date() } } });
  await prisma.oAuthState.create({
    data: {
      userId,
      provider,
      stateHash: sha256(state).toString("hex"),
      codeVerifierCipher: encryptSecret(verifier),
      reconnectAccountId: reconnect?.accountId ?? null,
      expiresAt: new Date(Date.now() + STATE_TTL_MS),
    },
  });

  const params = new URLSearchParams({
    client_id: credentials.clientId,
    redirect_uri: redirectUri(provider),
    response_type: "code",
    ...(config.scopes.length ? { scope: config.scopes.join(" ") } : {}),
    state,
    ...(config.family === "zoom" ? {} : { code_challenge: sha256(verifier).toString("base64url"), code_challenge_method: "S256" }),
    ...config.extraParams,
  });
  return `${config.authorizeUrl}?${params.toString()}`;
}

/**
 * Redeems a state value. Returns null when it is unknown, expired, already
 * used, or belongs to another user. The conditional update makes a replay lose.
 */
export async function consumeState(
  userId: string,
  provider: OAuthProviderId,
  state: string,
): Promise<{ codeVerifier: string; reconnectAccountId: string | null } | null> {
  const stateHash = sha256(state).toString("hex");
  const claimed = await prisma.oAuthState.updateMany({
    where: { stateHash, userId, provider, consumedAt: null, expiresAt: { gt: new Date() } },
    data: { consumedAt: new Date() },
  });
  if (claimed.count !== 1) return null;
  const record = await prisma.oAuthState.findUniqueOrThrow({ where: { stateHash } });
  const codeVerifier = decryptSecret(record.codeVerifierCipher);
  return codeVerifier ? { codeVerifier, reconnectAccountId: record.reconnectAccountId } : null;
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: Date;
  scopes: string[];
}

const basicAuth = (credentials: { clientId: string; clientSecret: string }) =>
  `Basic ${Buffer.from(`${credentials.clientId}:${credentials.clientSecret}`).toString("base64")}`;

async function tokenRequest(provider: OAuthProviderId, fields: Record<string, string>): Promise<TokenSet> {
  const config = OAUTH[provider];
  const credentials = config.credentials();
  if (!credentials) throw new ProviderError("rejected", `${config.label} is not configured`);

  const basic = config.family === "zoom";
  let response: Response;
  try {
    response = await fetch(config.tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        ...(basic ? { Authorization: basicAuth(credentials) } : {}),
      },
      body: new URLSearchParams({
        ...(basic ? {} : { client_id: credentials.clientId, client_secret: credentials.clientSecret }),
        ...fields,
      }),
      signal: AbortSignal.timeout(15_000),
      redirect: "error",
    });
  } catch (cause) {
    throw new ProviderError("unavailable", "The sign-in service did not answer", { cause });
  }
  const body = (await response.json().catch(() => ({}))) as {
    access_token?: string;
    refresh_token?: string;
    expires_in?: number;
    scope?: string;
    error?: string;
  };
  if (!response.ok || !body.access_token) {
    if (response.status >= 500 || response.status === 429) {
      throw new ProviderError("unavailable", `Sign-in service error ${response.status}`);
    }
    // invalid_grant: consent withdrawn, password changed, or token expired.
    if (body.error === "invalid_grant" || body.error === "interaction_required") {
      throw new ProviderError("auth", "Access was withdrawn or has expired");
    }
    throw new ProviderError("rejected", `Sign-in service refused the request (${body.error ?? response.status})`);
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? null,
    expiresAt: new Date(Date.now() + (body.expires_in ?? 3600) * 1000),
    scopes: (body.scope ?? "").split(/\s+/).filter(Boolean),
  };
}

export function exchangeCode(provider: OAuthProviderId, code: string, codeVerifier: string): Promise<TokenSet> {
  return tokenRequest(provider, {
    grant_type: "authorization_code",
    code,
    ...(OAUTH[provider].family === "zoom" ? {} : { code_verifier: codeVerifier }),
    redirect_uri: redirectUri(provider),
  });
}

export function refreshTokens(provider: OAuthProviderId, refreshToken: string): Promise<TokenSet> {
  return tokenRequest(provider, { grant_type: "refresh_token", refresh_token: refreshToken });
}

/** Required scopes the user did not grant. Graph may return full resource URLs. */
export function missingScopes(provider: OAuthProviderId, granted: string[]): string[] {
  const normalized = new Set(granted.map((scope) => scope.replace("https://graph.microsoft.com/", "").toLowerCase()));
  return OAUTH[provider].requiredScopes.filter((scope) => !normalized.has(scope.toLowerCase()));
}

export interface ProviderProfile {
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
}

export async function fetchProfile(provider: OAuthProviderId, accessToken: string): Promise<ProviderProfile> {
  const { family } = OAUTH[provider];
  const url = {
    google: "https://openidconnect.googleapis.com/v1/userinfo",
    microsoft: "https://graph.microsoft.com/v1.0/me?$select=id,displayName,mail,userPrincipalName",
    zoom: "https://api.zoom.us/v2/users/me",
  }[family];
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15_000),
    redirect: "error",
  }).catch((cause: unknown) => {
    throw new ProviderError("unavailable", "The provider did not answer", { cause });
  });
  if (!response.ok) throw new ProviderError("rejected", `Profile request failed (${response.status})`);
  const body = (await response.json()) as Record<string, string | undefined>;
  const externalAccountId = family === "google" ? body.sub : body.id;
  const emailAddress = (family === "microsoft" ? (body.mail ?? body.userPrincipalName) : body.email)?.toLowerCase();
  const name = {
    google: body.name,
    microsoft: body.displayName,
    zoom: body.display_name || [body.first_name, body.last_name].filter(Boolean).join(" "),
  }[family];
  if (!externalAccountId || !emailAddress) throw new ProviderError("rejected", "The provider returned no account identity");
  return {
    externalAccountId,
    emailAddress,
    displayName: name || emailAddress,
  };
}

/**
 * Withdraws the grant at the provider. Microsoft has no equivalent endpoint
 * for a single app grant; the caller deletes the stored tokens either way.
 */
export async function revokeGrant(provider: OAuthProviderId, refreshToken: string): Promise<boolean> {
  const { family, credentials } = OAUTH[provider];
  if (family === "microsoft") return false;
  const client = family === "zoom" ? credentials() : null;
  const response = await fetch(family === "zoom" ? "https://zoom.us/oauth/revoke" : "https://oauth2.googleapis.com/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", ...(client ? { Authorization: basicAuth(client) } : {}) },
    body: new URLSearchParams({ token: refreshToken }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  return response?.ok ?? false;
}
