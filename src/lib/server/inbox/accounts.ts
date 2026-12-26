import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { draftFileKeys, removeObjects } from "@/lib/server/inbox/draft-files";
import { runSync, type SyncOutcome } from "@/lib/server/inbox/sync";
import { simulateDevIncoming, loadDevSeeds } from "@/lib/inbox/providers/dev/adapter";
import type { AccountView } from "@/lib/inbox/model";
import { decryptSecret } from "@/lib/server/crypto";
import { ProviderError } from "@/lib/server/inbox/providers/errors";
import {
  consumeState,
  exchangeCode,
  fetchProfile,
  isOAuthProvider,
  missingScopes,
  revokeGrant,
  type MailOAuthId,
} from "@/lib/server/inbox/providers/oauth";
import { storeTokens } from "@/lib/server/inbox/providers/tokens";
import { stopWatch } from "@/lib/server/inbox/providers/watch";
import { accountToView } from "@/lib/server/inbox/queries";

/**
 * Connected-account lifecycle (Part 3.2): connect, sync, disconnect, and the
 * development provider's simulate-incoming tool. Every function takes the
 * owning userId and re-checks ownership — callers never pass trusted data.
 */

const DEV_STORE_DIR = path.join(process.cwd(), ".data", "dev-mailbox");

export async function connectDevAccount(userId: string): Promise<
  { ok: true; account: AccountView; sync: SyncOutcome } | { ok: false; message: string }
> {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) return { ok: false, message: "Account not found." };

  const existing = await prisma.connectedAccount.findFirst({
    where: { userId, provider: "dev", status: { not: "disconnected" } },
  });

  const account =
    existing ??
    (await prisma.connectedAccount.create({
      data: {
        userId,
        provider: "dev",
        externalAccountId: `dev-${userId.slice(0, 12)}`,
        emailAddress: user.email,
        displayName: `${user.name} — Development mailbox`,
        status: "connected",
        isDevelopment: true,
        connection: {
          create: {
            grantedScopes: "development-local",
            status: "active",
          },
        },
      },
    }));

  const sync = await runSync(account, existing ? "incremental" : "initial");

  if (!existing) {
    await applyDevSeedStates(userId, account.id);
    await prisma.notification.create({
      data: {
        userId,
        kind: "inbox",
        title: "Development mailbox connected",
        body: "Sample data — labeled development fixtures throughout.",
        href: "/inbox",
      },
    });
  }

  await writeAudit({
    userId,
    action: "account.connect",
    targetType: "connectedAccount",
    targetId: account.id,
    metadata: { provider: "dev" },
  });

  const view = await accountToView(account);
  return { ok: true, account: view, sync };
}

/**
 * Development fixture seeds (Part 9): the fixture table declares initial
 * read/starred/archived/snoozed states so list states are demonstrable.
 * These are applied exactly once, at first connect, and only to the
 * development provider.
 */
async function applyDevSeedStates(userId: string, accountId: string): Promise<void> {
  const account = await prisma.connectedAccount.findUnique({ where: { id: accountId } });
  if (!account || account.provider !== "dev") return;

  const seeds = await loadDevSeeds({
    userId,
    connectedAccountId: account.id,
    externalAccountId: account.externalAccountId,
    emailAddress: account.emailAddress,
    displayName: account.displayName,
  });
  const conversations = await prisma.conversation.findMany({
    where: { connectedAccountId: accountId, externalThreadId: { in: Object.keys(seeds) } },
    select: { id: true, externalThreadId: true },
  });
  const now = Date.now();
  await prisma.$transaction(
    conversations.map(({ id, externalThreadId }) => {
      const seed = seeds[externalThreadId]!;
      return prisma.inboxState.update({
        where: { userId_conversationId: { userId, conversationId: id } },
        data: {
          isRead: seed.isRead,
          isStarred: seed.isStarred,
          archivedAt: seed.isArchived ? new Date(now) : null,
          snoozedUntil:
            seed.snoozedUntilOffsetMinutes !== null ? new Date(now + seed.snoozedUntilOffsetMinutes * 60_000) : null,
        },
      });
    }),
  );
}

/* ─── Real providers ──────────────────────────────────────────────────────── */

export type ConnectFailure = "expired" | "permissions" | "wrong-account" | "failed";

/**
 * Finishes an authorization: redeems the single-use state, exchanges the code,
 * checks the granted permissions and the mailbox identity, and stores the
 * encrypted tokens. Nothing is stored unless every check passes.
 */
export async function completeConnection(
  userId: string,
  provider: MailOAuthId,
  params: { state: string; code: string },
): Promise<{ ok: true; accountId: string } | { ok: false; reason: ConnectFailure }> {
  const pending = await consumeState(userId, provider, params.state);
  if (!pending) return { ok: false, reason: "expired" };

  const fail = async (reason: ConnectFailure) => {
    await writeAudit({
      userId,
      action: "account.connect",
      outcome: reason === "failed" ? "error" : "denied",
      metadata: { provider, reason },
    });
    return { ok: false, reason } as const;
  };

  try {
    const tokens = await exchangeCode(provider, params.code, pending.codeVerifier);
    if (missingScopes(provider, tokens.scopes).length > 0) return await fail("permissions");
    const profile = await fetchProfile(provider, tokens.accessToken);

    if (pending.reconnectAccountId) {
      const target = await prisma.connectedAccount.findFirst({
        where: { id: pending.reconnectAccountId, userId, provider },
      });
      if (target && target.externalAccountId !== profile.externalAccountId) return await fail("wrong-account");
    }

    const healthy = {
      emailAddress: profile.emailAddress,
      displayName: profile.displayName,
      status: "connected",
      lastSyncError: null,
      syncFailures: 0,
      nextSyncAt: null,
    };
    const account = await prisma.connectedAccount.upsert({
      where: {
        userId_provider_externalAccountId: { userId, provider, externalAccountId: profile.externalAccountId },
      },
      create: { userId, provider, externalAccountId: profile.externalAccountId, ...healthy },
      update: healthy,
    });
    await storeTokens(account.id, tokens);
    await writeAudit({
      userId,
      action: pending.reconnectAccountId ? "account.reconnect" : "account.connect",
      targetType: "connectedAccount",
      targetId: account.id,
      metadata: { provider },
    });
    return { ok: true, accountId: account.id };
  } catch (error) {
    console.error("[inbox-oauth] connection failed", error instanceof ProviderError ? error.message : "internal");
    return fail("failed");
  }
}

export async function disconnectAccount(
  userId: string,
  accountId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const account = await prisma.connectedAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) return { ok: false, message: "Connected account not found." };

  // Withdraw access at the provider first; a failure there must not keep the
  // user from removing their data here.
  const { provider } = account;
  if (isOAuthProvider(provider)) {
    await stopWatch(account).catch(() => undefined);
    const [connection, alsoConnected, calendars, addressBooks] = await Promise.all([
      prisma.providerConnection.findUnique({ where: { connectedAccountId: account.id } }),
      // The grant belongs to the mailbox: keep it while another user relies on it.
      prisma.connectedAccount.count({
        where: { provider, externalAccountId: account.externalAccountId, id: { not: account.id } },
      }),
      // Google withdraws all grants of the app at once, the calendar's too.
      prisma.calendarAccount.count({
        where: { provider: "google", externalAccountId: account.externalAccountId, status: { not: "disconnected" } },
      }),
      prisma.contactConnection.count({ where: { externalAccountId: account.externalAccountId } }),
    ]);
    const refreshToken = connection?.refreshTokenCipher ? decryptSecret(connection.refreshTokenCipher) : null;
    if (refreshToken && alsoConnected + calendars + addressBooks === 0) await revokeGrant(provider, refreshToken);
  }

  // Removing the account cascades to conversations, messages, states, jobs.
  // (Privacy: disconnecting deletes synced mailbox data.)
  if (account.provider === "dev") {
    await fs.rm(path.join(DEV_STORE_DIR, `${account.id}.json`), { force: true });
  }
  const files = await draftFileKeys({ connectedAccountId: account.id });
  await prisma.connectedAccount.delete({ where: { id: account.id } });
  await removeObjects(files);

  await writeAudit({
    userId,
    action: "account.disconnect",
    targetType: "connectedAccount",
    targetId: account.id,
    metadata: { provider: account.provider },
  });
  return { ok: true };
}

export async function syncAccountNow(
  userId: string,
  accountId: string,
): Promise<{ ok: true; sync: SyncOutcome } | { ok: false; message: string }> {
  const account = await prisma.connectedAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) return { ok: false, message: "Connected account not found." };
  const sync = await runSync(account, "incremental");
  return { ok: true, sync };
}

/**
 * Development tool: simulates one incoming message on the dev remote, then
 * runs an incremental sync so the change flows through the real pipeline.
 */
export async function simulateIncomingForAccount(
  userId: string,
  accountId: string,
): Promise<
  { ok: true; from: string; subject: string; sync: SyncOutcome } | { ok: false; message: string }
> {
  const account = await prisma.connectedAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) return { ok: false, message: "Connected account not found." };
  if (account.provider !== "dev") {
    return { ok: false, message: "Simulated mail is only available for the development mailbox." };
  }

  const incoming = await simulateDevIncoming({
    userId,
    connectedAccountId: account.id,
    externalAccountId: account.externalAccountId,
    emailAddress: account.emailAddress,
    displayName: account.displayName,
  });
  const sync = await runSync(account, "incremental");
  return { ok: true, ...incoming, sync };
}
