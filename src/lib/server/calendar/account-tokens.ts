import type { CalendarAccount } from "@prisma/client";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import { refreshTokens, type TokenSet } from "@/lib/server/inbox/providers/oauth";
import { calendarOAuthId } from "./providers/registry";
import type { AdapterContext } from "./providers/types";

/** Token vault of calendar accounts. Decrypted only here, never logged. */

const EXPIRY_MARGIN_MS = 2 * 60_000;

export async function storeCalendarTokens(accountId: string, tokens: TokenSet): Promise<void> {
  await prisma.calendarAccount.update({
    where: { id: accountId },
    data: {
      accessTokenCipher: encryptSecret(tokens.accessToken),
      // A refresh often returns no new refresh token: the old one stays valid.
      ...(tokens.refreshToken ? { refreshTokenCipher: encryptSecret(tokens.refreshToken) } : {}),
      tokenExpiresAt: tokens.expiresAt,
      ...(tokens.scopes.length ? { grantedScopes: tokens.scopes.join(" ") } : {}),
    },
  });
}

export async function markCalendarNeedsReconnect(accountId: string): Promise<void> {
  await prisma.calendarAccount.updateMany({
    where: { id: accountId, status: { not: "disconnected" } },
    data: {
      status: "needs-reconnect",
      accessTokenCipher: null,
      tokenExpiresAt: null,
      lastSyncError: "MeetingOS no longer has access to this calendar. Reconnect it to continue.",
    },
  });
}

const refreshing = new Map<string, Promise<string>>();

async function refresh(account: Pick<CalendarAccount, "id" | "provider" | "refreshTokenCipher">): Promise<string> {
  const oauthId = calendarOAuthId(account.provider);
  const refreshToken = account.refreshTokenCipher ? decryptSecret(account.refreshTokenCipher) : null;
  if (!oauthId || !refreshToken) {
    await markCalendarNeedsReconnect(account.id);
    throw new ProviderError("auth", "No usable refresh token");
  }
  try {
    const tokens = await refreshTokens(oauthId, refreshToken);
    await storeCalendarTokens(account.id, tokens);
    return tokens.accessToken;
  } catch (error) {
    if (error instanceof ProviderError && error.code === "auth") await markCalendarNeedsReconnect(account.id);
    throw error;
  }
}

async function accessToken(accountId: string, forceRefresh: boolean): Promise<string> {
  const account = await prisma.calendarAccount.findUnique({ where: { id: accountId } });
  if (!account || account.status === "disconnected" || account.status === "needs-reconnect") {
    throw new ProviderError("auth", "This calendar is not connected");
  }
  if (!forceRefresh && account.accessTokenCipher && account.tokenExpiresAt) {
    const token = decryptSecret(account.accessTokenCipher);
    if (token && account.tokenExpiresAt.getTime() - Date.now() > EXPIRY_MARGIN_MS) return token;
  }
  let pending = refreshing.get(accountId);
  if (!pending) {
    pending = refresh(account).finally(() => refreshing.delete(accountId));
    refreshing.set(accountId, pending);
  }
  return pending;
}

export function calendarContext(
  account: Pick<CalendarAccount, "id" | "userId" | "provider" | "externalAccountId" | "emailAddress" | "displayName">,
): AdapterContext {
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
              cached = accessToken(account.id, options?.forceRefresh ?? false);
              cached.catch(() => {
                cached = null;
              });
            }
            return cached;
          },
        }),
  };
}

/** Text for the calendar's owner. Never contains provider response bodies. */
export function describeCalendarError(error: unknown): string {
  if (!(error instanceof ProviderError)) return "Something went wrong while talking to the calendar.";
  switch (error.code) {
    case "auth":
      return "MeetingOS no longer has access to this calendar. Reconnect it to continue.";
    case "forbidden":
      return "The permissions granted to MeetingOS don't cover this. Reconnect and allow the requested access.";
    case "not-found":
      return "The calendar no longer has this event.";
    case "conflict":
      return "This event was changed in the connected calendar meanwhile, so that version was kept.";
    case "rate-limited":
      return "The calendar provider is limiting requests. MeetingOS will try again shortly.";
    case "unavailable":
      return "The calendar provider isn't responding. MeetingOS will try again shortly.";
    default:
      return "The calendar provider refused the change.";
  }
}
