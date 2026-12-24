import type { ConferencingConnection } from "@prisma/client";
import type { AdapterAccountContext } from "@/lib/inbox/providers/types";
import { writeAudit } from "@/lib/server/audit";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import {
  consumeState,
  exchangeCode,
  fetchProfile,
  missingScopes,
  oauthConfigured,
  refreshTokens,
  revokeGrant,
  type TokenSet,
} from "@/lib/server/inbox/providers/oauth";

/**
 * A host's own Zoom account. Tokens are encrypted, decrypted only here and
 * never logged. Zoom replaces the refresh token with every use, so refreshing
 * is serialized in the database: two servers must not spend the same one.
 */

const EXPIRY_MARGIN_MS = 2 * 60_000;

const tokenColumns = (tokens: TokenSet) => ({
  accessTokenCipher: encryptSecret(tokens.accessToken),
  ...(tokens.refreshToken ? { refreshTokenCipher: encryptSecret(tokens.refreshToken) } : {}),
  tokenExpiresAt: tokens.expiresAt,
  ...(tokens.scopes.length ? { grantedScopes: tokens.scopes.join(" ") } : {}),
});

export interface ZoomView {
  /** The server has a Zoom app to connect with. */
  available: boolean;
  status: "none" | "connected" | "needs-reconnect";
  emailAddress: string | null;
}

export async function getZoomView(userId: string): Promise<ZoomView> {
  const row = await prisma.conferencingConnection.findUnique({ where: { userId_provider: { userId, provider: "zoom" } }, select: { status: true, emailAddress: true } });
  return {
    available: oauthConfigured("zoom"),
    status: row ? (row.status === "connected" ? "connected" : "needs-reconnect") : "none",
    emailAddress: row?.emailAddress ?? null,
  };
}

export async function zoomConnected(userId: string): Promise<boolean> {
  return (await prisma.conferencingConnection.count({ where: { userId, provider: "zoom", status: "connected" } })) > 0;
}

export type ZoomConnectFailure = "expired" | "permissions" | "failed";

export async function completeZoomConnection(
  userId: string,
  params: { state: string; code: string },
): Promise<{ ok: true } | { ok: false; reason: ZoomConnectFailure }> {
  const pending = await consumeState(userId, "zoom", params.state);
  if (!pending) return { ok: false, reason: "expired" };
  const fail = async (reason: ZoomConnectFailure) => {
    await writeAudit({ userId, action: "conferencing.connect", outcome: reason === "failed" ? "error" : "denied", metadata: { provider: "zoom", reason } });
    return { ok: false as const, reason };
  };
  try {
    const tokens = await exchangeCode("zoom", params.code, pending.codeVerifier);
    if (missingScopes("zoom", tokens.scopes).length > 0) return await fail("permissions");
    const profile = await fetchProfile("zoom", tokens.accessToken);
    const data = { ...profile, ...tokenColumns(tokens), status: "connected" };
    const connection = await prisma.conferencingConnection.upsert({
      where: { userId_provider: { userId, provider: "zoom" } },
      create: { userId, provider: "zoom", ...data },
      update: data,
    });
    // Meetings that waited for this connection are tried again at once.
    await prisma.eventConference.updateMany({
      where: { provider: "zoom", status: { in: ["pending", "failed"] }, event: { ownerUserId: userId, endUtc: { gt: new Date() } } },
      data: { status: "pending", attempts: 0, nextAttemptAt: new Date() },
    });
    await writeAudit({ userId, action: "conferencing.connect", targetType: "conferencingConnection", targetId: connection.id, metadata: { provider: "zoom" } });
    return { ok: true };
  } catch (error) {
    console.error("[zoom-oauth] connection failed", error instanceof ProviderError ? error.message : "internal");
    return fail("failed");
  }
}

/** Meetings already made stay in the host's Zoom account, and their links work. */
export async function disconnectZoom(userId: string): Promise<void> {
  const row = await prisma.conferencingConnection.findUnique({ where: { userId_provider: { userId, provider: "zoom" } } });
  if (!row) return;
  const token = row.refreshTokenCipher ? decryptSecret(row.refreshTokenCipher) : null;
  if (token) await revokeGrant("zoom", token);
  await prisma.conferencingConnection.deleteMany({ where: { id: row.id } });
  await writeAudit({ userId, action: "conferencing.disconnect", targetType: "conferencingConnection", targetId: row.id, metadata: { provider: "zoom" } });
}

/** The user removed the app at Zoom, which requires their data to be deleted. */
export async function forgetZoomAccount(externalAccountId: string): Promise<number> {
  const rows = await prisma.conferencingConnection.findMany({ where: { provider: "zoom", externalAccountId } });
  for (const row of rows) {
    await prisma.$transaction([
      prisma.eventConference.deleteMany({ where: { provider: "zoom", event: { ownerUserId: row.userId } } }),
      prisma.conferencingConnection.deleteMany({ where: { id: row.id } }),
      prisma.notification.create({
        data: {
          userId: row.userId,
          kind: "calendar",
          title: "Zoom was disconnected",
          body: "The app was removed at Zoom. New Zoom bookings won't get a link until you connect it again.",
          href: "/calendar/scheduling?tab=connections",
        },
      }),
    ]);
    await writeAudit({ userId: row.userId, action: "conferencing.deauthorized", targetType: "conferencingConnection", targetId: row.id, metadata: { provider: "zoom" } });
  }
  return rows.length;
}

async function markNeedsReconnect(id: string) {
  await prisma.conferencingConnection.updateMany({
    where: { id },
    data: { status: "needs-reconnect", accessTokenCipher: null, tokenExpiresAt: null },
  });
}

/** `rejected`: the token Zoom just refused, when that is why we are asking. */
async function accessToken(id: string, rejected: string | null): Promise<string> {
  const usable = (row: ConferencingConnection) => {
    const token = row.accessTokenCipher ? decryptSecret(row.accessTokenCipher) : null;
    const fresh = (row.tokenExpiresAt?.getTime() ?? 0) - Date.now() > EXPIRY_MARGIN_MS;
    return token && fresh && token !== rejected ? token : null;
  };
  const current = await prisma.conferencingConnection.findUnique({ where: { id } });
  if (!current || current.status !== "connected") throw new ProviderError("auth", "Zoom is not connected");
  const token = usable(current);
  if (token) return token;
  try {
    return await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"zoom-token:" + id}))`;
        const row = await tx.conferencingConnection.findUnique({ where: { id } });
        if (!row) throw new ProviderError("auth", "Zoom is not connected");
        const renewed = usable(row);
        if (renewed) return renewed;
        const refreshToken = row.refreshTokenCipher ? decryptSecret(row.refreshTokenCipher) : null;
        if (!refreshToken) throw new ProviderError("auth", "No usable refresh token");
        const tokens = await refreshTokens("zoom", refreshToken);
        await tx.conferencingConnection.update({ where: { id }, data: tokenColumns(tokens) });
        return tokens.accessToken;
      },
      { timeout: 30_000, maxWait: 15_000 },
    );
  } catch (error) {
    if (error instanceof ProviderError && error.code === "auth") await markNeedsReconnect(id);
    throw error;
  }
}

export async function zoomContext(userId: string): Promise<AdapterAccountContext> {
  const row = await prisma.conferencingConnection.findUnique({ where: { userId_provider: { userId, provider: "zoom" } } });
  if (!row || row.status !== "connected") throw new ProviderError("auth", "Zoom is not connected");
  let last: string | null = null;
  return {
    userId,
    connectedAccountId: row.id,
    externalAccountId: row.externalAccountId,
    emailAddress: row.emailAddress,
    displayName: row.displayName,
    getAccessToken: async (options?: { forceRefresh?: boolean }) => {
      last = await accessToken(row.id, options?.forceRefresh ? last : null);
      return last;
    },
  };
}
