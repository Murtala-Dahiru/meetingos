import { randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Calendar, CalendarAccount } from "@prisma/client";
import { decryptSecret, encryptSecret } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { mapLimited } from "@/lib/server/inbox/providers/http";
import { calendarContext } from "./account-tokens";
import { getCalendarAdapter } from "./providers/registry";

/**
 * Change notifications from Google and Microsoft. A notification only means
 * "look again"; the data always comes from a normal sync. Without a public
 * HTTPS address there are none, and calendars update on schedule and on use.
 */
const RENEW_BEFORE_MS = 24 * 3_600_000;

function callbackUrl(provider: string): string | null {
  const base = process.env.APP_URL;
  return base?.startsWith("https://") ? new URL(`/api/calendar/webhooks/${provider}`, base).toString() : null;
}

export async function ensureCalendarWatches(account: CalendarAccount): Promise<void> {
  const url = callbackUrl(account.provider);
  const adapter = getCalendarAdapter(account.provider);
  if (!url || !adapter.watch) return;
  const calendars = await prisma.calendar.findMany({
    where: {
      calendarAccountId: account.id,
      OR: [{ watchExpiresAt: null }, { watchExpiresAt: { lt: new Date(Date.now() + RENEW_BEFORE_MS) } }],
    },
  });
  const ctx = calendarContext(account);
  await mapLimited(calendars, 2, async (calendar) => {
    const secret = randomBytes(32).toString("base64url");
    // Some calendars (holidays, for example) can't be watched; they still sync.
    const created = await adapter.watch!(ctx, calendar.externalCalendarId, { id: randomUUID(), secret, url }).catch(() => null);
    if (!created) return;
    await prisma.calendar.update({
      where: { id: calendar.id },
      data: {
        watchId: created.watchId,
        watchResourceId: created.resourceId,
        watchExpiresAt: created.expiresAt,
        watchSecretCipher: encryptSecret(secret),
      },
    });
    // The old channel ends after the new one runs, so no change is missed.
    if (calendar.watchId) {
      await adapter.unwatch?.(ctx, { watchId: calendar.watchId, resourceId: calendar.watchResourceId }).catch(() => undefined);
    }
  });
}

export async function stopCalendarWatches(account: CalendarAccount): Promise<void> {
  const adapter = getCalendarAdapter(account.provider);
  if (!adapter.unwatch) return;
  const calendars = await prisma.calendar.findMany({ where: { calendarAccountId: account.id, watchId: { not: null } } });
  const ctx = calendarContext(account);
  await mapLimited(calendars, 3, (calendar) =>
    adapter.unwatch!(ctx, { watchId: calendar.watchId!, resourceId: calendar.watchResourceId }).catch(() => undefined),
  );
}

export async function renewCalendarWatches(limit = 25): Promise<number> {
  if (!callbackUrl("google")) return 0;
  const accounts = await prisma.calendarAccount.findMany({
    where: {
      provider: { in: ["google", "outlook"] },
      status: "connected",
      calendars: { some: { OR: [{ watchExpiresAt: null }, { watchExpiresAt: { lt: new Date(Date.now() + RENEW_BEFORE_MS) } }] } },
    },
    take: limit,
  });
  await mapLimited(accounts, 3, (account) => ensureCalendarWatches(account).catch(() => undefined));
  return accounts.length;
}

/** Checks the secret agreed on when the channel was opened. */
export function isGenuineNotification(calendar: Pick<Calendar, "watchSecretCipher">, received: unknown): boolean {
  const expected = calendar.watchSecretCipher ? decryptSecret(calendar.watchSecretCipher) : null;
  if (!expected || typeof received !== "string") return false;
  const [a, b] = [Buffer.from(expected), Buffer.from(received)];
  return a.length === b.length && timingSafeEqual(a, b);
}
