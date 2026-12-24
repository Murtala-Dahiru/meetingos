import type { CalendarAccount } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { decryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import {
  consumeState,
  exchangeCode,
  fetchProfile,
  missingScopes,
  revokeGrant,
} from "@/lib/server/inbox/providers/oauth";
import { storeCalendarTokens } from "./account-tokens";
import { seedDevCalendarFixtures } from "./providers/dev";
import { calendarOAuthId, calendarProviderOptions } from "./providers/registry";
import { syncCalendarAccount } from "./sync";
import { stopCalendarWatches } from "./watch";

export type ConnectFailure = "expired" | "permissions" | "wrong-account" | "failed";

/** Finishes the consent flow. Nothing is stored unless every check passes. */
export async function completeCalendarConnection(
  userId: string,
  provider: "google" | "outlook",
  params: { state: string; code: string },
): Promise<{ ok: true; account: CalendarAccount } | { ok: false; reason: ConnectFailure }> {
  const oauthId = calendarOAuthId(provider)!;
  const pending = await consumeState(userId, oauthId, params.state);
  if (!pending) return { ok: false, reason: "expired" };
  const fail = async (reason: ConnectFailure) => {
    await writeAudit({
      userId,
      action: "calendar.account.connect",
      outcome: reason === "failed" ? "error" : "denied",
      metadata: { provider, reason },
    });
    return { ok: false as const, reason };
  };

  try {
    const tokens = await exchangeCode(oauthId, params.code, pending.codeVerifier);
    if (missingScopes(oauthId, tokens.scopes).length > 0) return await fail("permissions");
    const profile = await fetchProfile(oauthId, tokens.accessToken);
    if (pending.reconnectAccountId) {
      const target = await prisma.calendarAccount.findFirst({ where: { id: pending.reconnectAccountId, userId, provider } });
      if (target && target.externalAccountId !== profile.externalAccountId) return await fail("wrong-account");
    }
    const healthy = {
      emailAddress: profile.emailAddress,
      displayName: profile.displayName,
      status: "connected",
      lastSyncError: null,
      syncLeaseUntil: null,
    };
    const account = await prisma.calendarAccount.upsert({
      where: { userId_provider_externalAccountId: { userId, provider, externalAccountId: profile.externalAccountId } },
      create: { userId, provider, externalAccountId: profile.externalAccountId, ...healthy },
      update: healthy,
    });
    await storeCalendarTokens(account.id, tokens);
    await writeAudit({
      userId,
      action: pending.reconnectAccountId ? "calendar.account.reconnect" : "calendar.account.connect",
      targetType: "calendarAccount",
      targetId: account.id,
      metadata: { provider },
    });
    return { ok: true, account };
  } catch (error) {
    console.error("[calendar-oauth] connection failed", error instanceof ProviderError ? error.message : "internal");
    return fail("failed");
  }
}

/** Connects the sample calendar. Development and demo installations only. */
export async function connectDevCalendarAccount(
  userId: string,
): Promise<{ ok: true; accountId: string; synced: number } | { ok: false; message: string }> {
  if (!calendarProviderOptions().some((option) => option.id === "dev")) {
    return { ok: false, message: "The sample calendar isn't available here." };
  }
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, message: "Account not found." };
  const externalAccountId = `dev-${user.email.toLowerCase()}`;
  await seedDevCalendarFixtures(externalAccountId);
  const account = await prisma.calendarAccount.upsert({
    where: { userId_provider_externalAccountId: { userId, provider: "dev", externalAccountId } },
    create: {
      userId,
      provider: "dev",
      externalAccountId,
      emailAddress: user.email,
      displayName: "Sample calendar",
      isDevelopment: true,
    },
    update: { status: "connected", lastSyncError: null },
  });
  const result = await syncCalendarAccount(userId, account.id, "initial");
  await writeAudit({
    userId,
    action: "calendar.account.connect",
    targetType: "calendarAccount",
    targetId: account.id,
    metadata: { provider: "dev" },
  });
  return result.ok
    ? { ok: true, accountId: account.id, synced: result.data.upserted }
    : { ok: false, message: result.message };
}

/**
 * Disconnects an account: stops notifications, withdraws access where the
 * provider allows it, deletes the tokens and every imported copy. Events made
 * in MeetingOS stay, on the built-in calendar.
 */
export async function disconnectCalendarAccount(
  userId: string,
  accountId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const account = await prisma.calendarAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) return { ok: false, message: "Calendar account not found." };

  await stopCalendarWatches(account).catch(() => undefined);
  const oauthId = calendarOAuthId(account.provider);
  const refreshToken = account.refreshTokenCipher ? decryptSecret(account.refreshTokenCipher) : null;
  if (oauthId && refreshToken) {
    // Google withdraws every grant of the app at once: keep it while mail or
    // another person's connection to the same account relies on it.
    const [mailboxes, calendars, addressBooks] = await Promise.all([
      prisma.connectedAccount.count({ where: { provider: "gmail", externalAccountId: account.externalAccountId } }),
      prisma.calendarAccount.count({
        where: {
          provider: account.provider,
          externalAccountId: account.externalAccountId,
          id: { not: account.id },
          status: { not: "disconnected" },
        },
      }),
      prisma.contactConnection.count({ where: { externalAccountId: account.externalAccountId } }),
    ]);
    if (mailboxes + calendars + addressBooks === 0) await revokeGrant(oauthId, refreshToken);
  }

  await prisma.$transaction(
    async (tx) => {
      const inAccount = { calendar: { calendarAccountId: accountId } };
      await tx.calendarProviderMapping.deleteMany({ where: { event: inAccount } });
      // Notes and decisions of a meeting outlive the imported calendar entry.
      await tx.meetingRecord.updateMany({
        where: { calendarEvent: { ...inAccount, source: "sync" } },
        data: { calendarEventId: null },
      });
      await tx.calendarEvent.deleteMany({ where: { ...inAccount, source: "sync" } });
      await tx.calendarEvent.updateMany({
        where: inAccount,
        data: { calendarId: null, provider: "meetingos", providerEventId: null, providerEtag: null, providerSeriesId: null },
      });
      await tx.calendar.deleteMany({ where: { calendarAccountId: accountId } });
      await tx.calendarAccount.delete({ where: { id: accountId } });
    },
    { timeout: 60_000, maxWait: 15_000 },
  );
  await writeAudit({
    userId,
    action: "calendar.account.disconnect",
    targetType: "calendarAccount",
    targetId: accountId,
    metadata: { provider: account.provider },
  });
  return { ok: true };
}
