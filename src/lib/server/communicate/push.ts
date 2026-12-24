import { sendNotification } from "web-push";
import { prisma } from "@/lib/server/db";

/**
 * Push to browsers and installed apps, through the standard Web Push
 * protocol: no account with a provider, only a key pair of our own
 * (`npx web-push generate-vapid-keys`). Off until the keys are set.
 *
 * Each push is a row with its attempts, claimed before sending, so the
 * scheduler and a request can't send the same one twice.
 */

const MAX_ATTEMPTS = 5;

export const pushPublicKey = () => process.env.VAPID_PUBLIC_KEY || null;
export const pushConfigured = () => Boolean(process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY && process.env.VAPID_SUBJECT);

export async function deliverPush(now = new Date(), limit = 100): Promise<number> {
  if (!pushConfigured()) return 0;
  const vapidDetails = { subject: process.env.VAPID_SUBJECT!, publicKey: process.env.VAPID_PUBLIC_KEY!, privateKey: process.env.VAPID_PRIVATE_KEY! };
  const due = await prisma.notificationDelivery.findMany({
    where: { status: "pending", nextAttemptAt: { lte: now } },
    include: { notification: { include: { user: { select: { pushSubscriptions: true } } } } },
    orderBy: { nextAttemptAt: "asc" },
    take: limit,
  });
  let sent = 0;
  await Promise.all(
    due.map(async (row) => {
      const attempt = row.attempts + 1;
      const claimed = await prisma.notificationDelivery.updateMany({
        where: { id: row.id, status: "pending", attempts: row.attempts },
        data: { attempts: attempt, nextAttemptAt: new Date(now.getTime() + 60_000 * 2 ** attempt) },
      });
      if (claimed.count !== 1) return;
      const finish = (status: string, lastError: string | null = null) =>
        prisma.notificationDelivery.update({ where: { id: row.id }, data: { status, lastError, sentAt: status === "sent" ? new Date() : null } });
      if (row.notification.readAt || row.notification.user.pushSubscriptions.length === 0) return void (await finish("skipped"));

      // The text stays out: a push passes through the browser maker's servers
      // and shows on a locked screen.
      const payload = JSON.stringify({ title: row.notification.title, href: row.notification.href, tag: row.notification.dedupeKey, kind: row.notification.kind });
      const results = await Promise.allSettled(
        row.notification.user.pushSubscriptions.map(async (device) => {
          try {
            const call = row.notification.kind === "call";
            await sendNotification({ endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } }, payload, { vapidDetails, TTL: call ? 45 : 86_400, urgency: call ? "high" : "normal", timeout: 8_000 });
          } catch (error) {
            const status = (error as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) return void (await prisma.pushSubscription.deleteMany({ where: { id: device.id } }));
            throw error;
          }
        }),
      );
      const error = results.find((result): result is PromiseRejectedResult => result.status === "rejected")?.reason as Error | undefined;
      if (results.some((result) => result.status === "fulfilled")) {
        sent += 1;
        await finish("sent", error?.message.slice(0, 200) ?? null);
      } else if (attempt >= MAX_ATTEMPTS) await finish("failed", error?.message.slice(0, 200) ?? null);
      else await prisma.notificationDelivery.update({ where: { id: row.id }, data: { lastError: error?.message.slice(0, 200) ?? null } });
    }),
  );
  return sent;
}

/** Endpoints come from the browser. Only real push services are contacted. */
const PUSH_HOSTS = [/(^|\.)googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];
export function isPushEndpoint(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.port && PUSH_HOSTS.some((host) => host.test(url.hostname));
  } catch {
    return false;
  }
}
