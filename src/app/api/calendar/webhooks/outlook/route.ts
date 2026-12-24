import { createHash } from "node:crypto";
import { after, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { recordEvent } from "@/lib/server/inbox/providers/watch";
import { syncCalendarAccount } from "@/lib/server/calendar/sync";
import { ensureCalendarWatches, isGenuineNotification } from "@/lib/server/calendar/watch";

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

/** Microsoft Graph change and lifecycle notifications for calendars. */
export async function POST(request: Request) {
  const token = new URL(request.url).searchParams.get("validationToken");
  if (token !== null) {
    return new NextResponse(token.slice(0, 1000), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "X-Content-Type-Options": "nosniff" },
    });
  }
  const accepted = new NextResponse(null, { status: 202 });
  const parsed = payload.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return accepted;

  const calendars = await prisma.calendar.findMany({
    where: { watchId: { in: [...new Set(parsed.data.value.map((item) => item.subscriptionId))] } },
    include: { account: true },
  });
  const due = new Map<string, (typeof calendars)[number]["account"]>();
  const renew = new Set<string>();
  for (const item of parsed.data.value) {
    const calendar = calendars.find((entry) => entry.watchId === item.subscriptionId);
    if (!calendar || calendar.account.provider !== "outlook" || !isGenuineNotification(calendar, item.clientState)) continue;
    if (item.lifecycleEvent) {
      await prisma.calendar.update({ where: { id: calendar.id }, data: { watchExpiresAt: null } });
      renew.add(calendar.account.id);
    } else {
      const { clientState: _secret, ...identity } = item;
      const key = createHash("sha256").update(JSON.stringify(identity)).digest("hex");
      if (!(await recordEvent("outlook-calendar", key, null))) continue;
    }
    due.set(calendar.account.id, calendar.account);
  }
  after(() =>
    Promise.all(
      [...due.values()].map(async (account) => {
        if (renew.has(account.id)) await ensureCalendarWatches(account).catch(() => undefined);
        await syncCalendarAccount(account.userId, account.id);
      }),
    ),
  );
  return accepted;
}
