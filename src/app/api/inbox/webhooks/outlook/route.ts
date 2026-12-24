import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { ensureWatch, matchesClientState, recordEvent } from "@/lib/server/inbox/providers/watch";
import { runSync, type SyncAccount } from "@/lib/server/inbox/sync";

export const maxDuration = 60;

const payload = z.object({
  value: z
    .array(
      z.looseObject({
        subscriptionId: z.string(),
        clientState: z.string().optional(),
        lifecycleEvent: z.string().optional(),
      }),
    )
    .max(1000),
});

/** Microsoft Graph change and lifecycle notifications. */
export async function POST(request: Request) {
  // Handshake: Graph expects its token back as plain text.
  const token = new URL(request.url).searchParams.get("validationToken");
  if (token !== null) {
    return new NextResponse(token.slice(0, 1000), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
    });
  }

  const parsed = payload.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return new NextResponse(null, { status: 202 });

  const connections = await prisma.providerConnection.findMany({
    where: { watchId: { in: [...new Set(parsed.data.value.map((item) => item.subscriptionId))] }, status: "active" },
    include: { connectedAccount: true },
  });
  const due = new Map<string, { account: SyncAccount; renew: boolean }>();
  for (const item of parsed.data.value) {
    const connection = connections.find((entry) => entry.watchId === item.subscriptionId);
    if (!connection || connection.connectedAccount.provider !== "outlook") continue;
    if (!(await matchesClientState(connection, item.clientState))) continue;
    const { clientState: _secret, ...identity } = item;
    const key = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
    if (!item.lifecycleEvent && !(await recordEvent("outlook", key, connection.connectedAccountId))) continue;
    if (item.lifecycleEvent) {
      // The subscription is ending or was dropped: force a fresh one.
      await prisma.providerConnection.update({ where: { id: connection.id }, data: { watchExpiresAt: null } });
    }
    const current = due.get(connection.connectedAccountId);
    due.set(connection.connectedAccountId, {
      account: connection.connectedAccount,
      renew: Boolean(item.lifecycleEvent) || Boolean(current?.renew),
    });
  }
  after(() =>
    Promise.all(
      [...due.values()].map(async ({ account, renew }) => {
        if (renew) await ensureWatch(account).catch(() => undefined);
        await runSync(account, "incremental");
      }),
    ),
  );
  return new NextResponse(null, { status: 202 });
}
