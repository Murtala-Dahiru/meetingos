import { NextResponse } from "next/server";
import { z } from "zod";
import { deliverDueBookingWork } from "@/lib/server/booking/work";
import { deliverDueReminders } from "@/lib/server/calendar/reminders";
import { prisma } from "@/lib/server/db";
import { deliverDueFollowUps } from "@/lib/server/people/followups";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";

/**
 * /api/notifications — read state for the notification bell.
 *   GET   → recent notifications + unread count (user-scoped)
 *   PATCH → mark specific notifications read ({ ids }) or all ({ all: true })
 *
 * Notifications are created by the modules that own the events (calendar
 * reminders, workspace activity). This route only reads and updates state —
 * it never creates content.
 */

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  // The scheduler does this for everyone; an open app doesn't wait for it.
  await Promise.all([deliverDueReminders(user.id), deliverDueFollowUps(user.id), deliverDueBookingWork({ userId: user.id })]).catch((error) => console.error("Reminder delivery failed", error));
  const [items, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  return NextResponse.json({
    ok: true,
    unreadCount,
    items: items.map((row) => ({
      id: row.id,
      kind: row.kind,
      title: row.title,
      body: row.body,
      href: row.href,
      readAt: row.readAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
    })),
  });
}

const patchSchema = z.object({
  ids: z.array(z.string().min(1)).max(50).optional(),
  all: z.boolean().optional(),
});

export async function PATCH(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const limit = rateLimit(`notifications:${user.id}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  }
  const parsed = patchSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
  const now = new Date();
  if (parsed.data.all) {
    const result = await prisma.notification.updateMany({
      where: { userId: user.id, readAt: null },
      data: { readAt: now },
    });
    return NextResponse.json({ ok: true, updated: result.count });
  }
  if (!parsed.data.ids?.length) {
    return NextResponse.json({ ok: false, message: "Nothing to mark." }, { status: 400 });
  }
  const result = await prisma.notification.updateMany({
    where: { userId: user.id, id: { in: parsed.data.ids }, readAt: null },
    data: { readAt: now },
  });
  return NextResponse.json({ ok: true, updated: result.count });
}
