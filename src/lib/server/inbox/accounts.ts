import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import { runSync, type SyncOutcome } from "@/lib/server/inbox/sync";
import { simulateDevIncoming, loadDevSeeds } from "@/lib/inbox/providers/dev/adapter";
import type { AccountView } from "@/lib/inbox/model";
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
  const now = new Date();

  for (const [threadExternalId, seed] of Object.entries(seeds)) {
    const conversation = await prisma.conversation.findUnique({
      where: {
        connectedAccountId_externalThreadId: { connectedAccountId: accountId, externalThreadId: threadExternalId },
      },
    });
    if (!conversation) continue;
    await prisma.inboxState.update({
      where: { userId_conversationId: { userId, conversationId: conversation.id } },
      data: {
        isRead: seed.isRead,
        isStarred: seed.isStarred,
        archivedAt: seed.isArchived ? now : null,
        snoozedUntil:
          seed.snoozedUntilOffsetMinutes !== null
            ? new Date(now.getTime() + seed.snoozedUntilOffsetMinutes * 60_000)
            : null,
      },
    });
  }
}

export async function disconnectAccount(
  userId: string,
  accountId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const account = await prisma.connectedAccount.findFirst({ where: { id: accountId, userId } });
  if (!account) return { ok: false, message: "Connected account not found." };

  // Removing the account cascades to conversations, messages, states, jobs.
  // (Privacy: disconnecting deletes synced mailbox data.)
  if (account.provider === "dev") {
    await fs.rm(path.join(DEV_STORE_DIR, `${account.id}.json`), { force: true });
  }
  await prisma.connectedAccount.delete({ where: { id: account.id } });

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
