import { prisma } from "@/lib/server/db";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import type { AdapterAccountContext } from "@/lib/inbox/providers/types";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { isOAuthProvider, refreshTokens, type TokenSet } from "@/lib/server/inbox/providers/oauth";

/**
 * Token vault. Tokens are encrypted at rest, decrypted only here, and handed
 * to adapters through a function so they never sit in a serializable object.
 */

const EXPIRY_MARGIN_MS = 2 * 60_000;

export async function storeTokens(connectedAccountId: string, tokens: TokenSet): Promise<void> {
  const data = {
    accessTokenCipher: encryptSecret(tokens.accessToken),
    // Providers often omit the refresh token on refresh: keep the old one then.
    ...(tokens.refreshToken ? { refreshTokenCipher: encryptSecret(tokens.refreshToken) } : {}),
    tokenExpiresAt: tokens.expiresAt,
    ...(tokens.scopes.length ? { grantedScopes: tokens.scopes.join(" ") } : {}),
    status: "active",
    revokedAt: null,
  };
  await prisma.providerConnection.upsert({
    where: { connectedAccountId },
    create: { connectedAccountId, ...data },
    update: data,
  });
}

/** Marks the account so that the UI asks for a reconnect and sync pauses. */
export async function markNeedsReconnect(connectedAccountId: string): Promise<void> {
  await prisma.$transaction([
    prisma.connectedAccount.updateMany({
      where: { id: connectedAccountId },
      data: {
        status: "needs-reconnect",
        lastSyncError: "MeetingOS no longer has access to this mailbox. Reconnect it to continue.",
      },
    }),
    prisma.providerConnection.updateMany({
      where: { connectedAccountId },
      data: { status: "revoked", revokedAt: new Date(), accessTokenCipher: null, tokenExpiresAt: null },
    }),
  ]);
}

// Parallel requests of one server share a refresh instead of racing.
const refreshing = new Map<string, Promise<string>>();

async function refresh(provider: string, connectedAccountId: string, refreshCipher: string | null): Promise<string> {
  const refreshToken = refreshCipher ? decryptSecret(refreshCipher) : null;
  if (!refreshToken || !isOAuthProvider(provider)) {
    await markNeedsReconnect(connectedAccountId);
    throw new ProviderError("auth", "No usable refresh token");
  }
  try {
    const tokens = await refreshTokens(provider, refreshToken);
    await storeTokens(connectedAccountId, tokens);
    return tokens.accessToken;
  } catch (error) {
    if (error instanceof ProviderError && error.code === "auth") await markNeedsReconnect(connectedAccountId);
    throw error;
  }
}

async function accessToken(provider: string, connectedAccountId: string, forceRefresh: boolean): Promise<string> {
  const connection = await prisma.providerConnection.findUnique({ where: { connectedAccountId } });
  if (!connection || connection.status !== "active") {
    throw new ProviderError("auth", "This mailbox is not connected");
  }
  if (!forceRefresh && connection.accessTokenCipher && connection.tokenExpiresAt) {
    const token = decryptSecret(connection.accessTokenCipher);
    if (token && connection.tokenExpiresAt.getTime() - Date.now() > EXPIRY_MARGIN_MS) return token;
  }
  let pending = refreshing.get(connectedAccountId);
  if (!pending) {
    pending = refresh(provider, connectedAccountId, connection.refreshTokenCipher).finally(() =>
      refreshing.delete(connectedAccountId),
    );
    refreshing.set(connectedAccountId, pending);
  }
  return pending;
}

export function accountContext(account: {
  id: string;
  userId: string;
  provider: string;
  externalAccountId: string;
  emailAddress: string;
  displayName: string;
}): AdapterAccountContext {
  // One operation reads the vault once; a rejected token forces a new read.
  let cached: Promise<string> | null = null;
  return {
    userId: account.userId,
    connectedAccountId: account.id,
    externalAccountId: account.externalAccountId,
    emailAddress: account.emailAddress,
    displayName: account.displayName,
    ...(account.provider === "dev"
      ? {}
      : {
          getAccessToken: (options?: { forceRefresh?: boolean }) => {
            if (!cached || options?.forceRefresh) {
              cached = accessToken(account.provider, account.id, options?.forceRefresh ?? false);
              cached.catch(() => {
                cached = null;
              });
            }
            return cached;
          },
        }),
  };
}
