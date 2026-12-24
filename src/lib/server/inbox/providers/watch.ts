import { createPublicKey, randomBytes, timingSafeEqual, verify, type JsonWebKey } from "node:crypto";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { mapLimited, providerFetch, providerJson } from "@/lib/server/inbox/providers/http";
import { accountContext } from "@/lib/server/inbox/providers/tokens";
import type { SyncAccount } from "@/lib/server/inbox/sync";

/**
 * Push notifications: Gmail through Google Pub/Sub, Outlook through Graph
 * subscriptions. A notification only says "look again"; the content always
 * comes from a normal sync. Push is an accelerator: scheduled syncs and the
 * daily reconciliation work without it.
 */

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1/users/me";
const GRAPH = "https://graph.microsoft.com/v1.0";
const GRAPH_LIFETIME_MS = 6 * 24 * 3_600_000; // the service allows just under seven days
const RENEW_BEFORE_MS = 2 * 24 * 3_600_000;

function publicOrigin(): string | null {
  const url = process.env.APP_URL;
  return url?.startsWith("https://") ? url : null;
}

export function pushConfigured(provider: string): boolean {
  if (provider === "gmail") {
    return Boolean(
      process.env.GMAIL_PUBSUB_TOPIC && process.env.GMAIL_PUSH_AUDIENCE && process.env.GMAIL_PUSH_SERVICE_ACCOUNT,
    );
  }
  return provider === "outlook" && publicOrigin() !== null;
}

/** Starts or renews the push channel of one account. */
export async function ensureWatch(account: SyncAccount): Promise<void> {
  if (!pushConfigured(account.provider)) return;
  const connection = await prisma.providerConnection.findUnique({ where: { connectedAccountId: account.id } });
  if (!connection || connection.status !== "active") return;
  if (connection.watchExpiresAt && connection.watchExpiresAt.getTime() - Date.now() > RENEW_BEFORE_MS) return;
  const context = accountContext(account);

  if (account.provider === "gmail") {
    const watch = await providerJson<{ expiration: string }>(context, `${GMAIL_API}/watch`, {
      method: "POST",
      json: { topicName: process.env.GMAIL_PUBSUB_TOPIC },
    });
    await prisma.providerConnection.update({
      where: { id: connection.id },
      data: { watchId: "gmail", watchExpiresAt: new Date(Number(watch.expiration)) },
    });
    return;
  }

  const expirationDateTime = new Date(Date.now() + GRAPH_LIFETIME_MS).toISOString();
  if (connection.watchId) {
    try {
      await providerFetch(context, `${GRAPH}/subscriptions/${encodeURIComponent(connection.watchId)}`, {
        method: "PATCH",
        json: { expirationDateTime },
      });
      await prisma.providerConnection.update({
        where: { id: connection.id },
        data: { watchExpiresAt: new Date(expirationDateTime) },
      });
      return;
    } catch (error) {
      if (!(error instanceof ProviderError && error.code === "not-found")) throw error;
    }
  }
  const notificationUrl = new URL("/api/inbox/webhooks/outlook", publicOrigin()!).toString();
  const clientState = randomBytes(32).toString("base64url");
  const created = await providerJson<{ id: string }>(context, `${GRAPH}/subscriptions`, {
    method: "POST",
    json: {
      changeType: "created,updated,deleted",
      resource: "me/messages",
      notificationUrl,
      lifecycleNotificationUrl: notificationUrl,
      expirationDateTime,
      clientState,
      latestSupportedTlsVersion: "v1_2",
    },
  });
  await prisma.providerConnection.update({
    where: { id: connection.id },
    data: {
      watchId: created.id,
      watchSecretCipher: encryptSecret(clientState),
      watchExpiresAt: new Date(expirationDateTime),
    },
  });
}

export async function stopWatch(account: SyncAccount): Promise<void> {
  const connection = await prisma.providerConnection.findUnique({ where: { connectedAccountId: account.id } });
  if (!connection?.watchId || connection.status !== "active") return;
  const context = accountContext(account);
  if (account.provider === "gmail") {
    await providerFetch(context, `${GMAIL_API}/stop`, { method: "POST" });
  } else if (account.provider === "outlook") {
    await providerFetch(context, `${GRAPH}/subscriptions/${encodeURIComponent(connection.watchId)}`, { method: "DELETE" });
  }
}

export async function renewDueWatches(limit = 50): Promise<number> {
  const providers = ["gmail", "outlook"].filter(pushConfigured);
  if (providers.length === 0) return 0;
  const accounts = await prisma.connectedAccount.findMany({
    where: {
      provider: { in: providers },
      status: { in: ["connected", "syncing", "error"] },
      connection: {
        status: "active",
        OR: [{ watchExpiresAt: null }, { watchExpiresAt: { lt: new Date(Date.now() + RENEW_BEFORE_MS) } }],
      },
    },
    take: limit,
  });
  const results = await mapLimited(accounts, 4, (account) =>
    ensureWatch(account).then(
      () => true,
      () => false, // the account keeps syncing on schedule; retried on the next run
    ),
  );
  return results.filter(Boolean).length;
}

/** Records a delivery. False when the same notification was seen before. */
export async function recordEvent(provider: string, dedupeKey: string, connectedAccountId: string | null) {
  const created = await prisma.providerEvent.createMany({
    data: [{ provider, dedupeKey, connectedAccountId }],
    skipDuplicates: true,
  });
  return created.count === 1;
}

/* ─── Notification authenticity ───────────────────────────────────────────── */

export async function matchesClientState(connection: { watchSecretCipher: string | null }, received: unknown) {
  const expected = connection.watchSecretCipher ? decryptSecret(connection.watchSecretCipher) : null;
  if (!expected || typeof received !== "string") return false;
  const [a, b] = [Buffer.from(expected), Buffer.from(received)];
  return a.length === b.length && timingSafeEqual(a, b);
}

type GoogleKey = JsonWebKey & { kid?: string };
let keyCache: { keys: GoogleKey[]; until: number } | null = null;

async function googleKeys(refresh: boolean): Promise<GoogleKey[]> {
  if (!refresh && keyCache && keyCache.until > Date.now()) return keyCache.keys;
  const response = await fetch("https://www.googleapis.com/oauth2/v3/certs", { signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new ProviderError("unavailable", "Google signing keys are unavailable");
  const { keys } = (await response.json()) as { keys: GoogleKey[] };
  keyCache = { keys, until: Date.now() + 3_600_000 };
  return keys;
}

/** Verifies the signed identity token Pub/Sub attaches to each push request. */
export async function verifyGooglePush(
  authorization: string | null,
  expected: { audience: string; serviceAccount: string },
): Promise<boolean> {
  const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(authorization ?? "")?.[1];
  if (!token) return false;
  const [header, payload, signature] = token.split(".") as [string, string, string];
  try {
    const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as Record<string, unknown>;
    const { alg, kid } = decode(header);
    if (alg !== "RS256" || typeof kid !== "string") return false;
    const key =
      (await googleKeys(false)).find((item) => item.kid === kid) ??
      (await googleKeys(true)).find((item) => item.kid === kid);
    if (!key) return false;
    const valid = verify(
      "RSA-SHA256",
      Buffer.from(`${header}.${payload}`),
      createPublicKey({ key, format: "jwk" }),
      Buffer.from(signature, "base64url"),
    );
    const claims = decode(payload);
    const now = Date.now() / 1000;
    return (
      valid &&
      (claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com") &&
      claims.aud === expected.audience &&
      claims.email === expected.serviceAccount &&
      claims.email_verified === true &&
      typeof claims.exp === "number" &&
      claims.exp > now - 30
    );
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    return false;
  }
}

/** Test helper. */
export function resetGoogleKeyCache(): void {
  keyCache = null;
}
