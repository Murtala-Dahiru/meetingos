import { after, NextResponse } from "next/server";
import { deliverDueReminders } from "@/lib/server/calendar/reminders";
import { refreshStaleCalendars } from "@/lib/server/calendar/sync";
import { getCalendarFeed } from "@/lib/server/calendar/workspace";
import { getSessionUser } from "@/lib/server/session";

export const maxDuration = 60;

const MAX_SPAN_MS = 120 * 86_400_000;

/** Events, calendars and connection state for the signed-in user. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Your session has ended. Sign in again." }, { status: 401 });
  const query = new URL(request.url).searchParams;
  const [start, end] = [new Date(query.get("start") ?? NaN), new Date(query.get("end") ?? NaN)];
  const span = end.getTime() - start.getTime();
  if (!(span > 0) || span > MAX_SPAN_MS) return NextResponse.json({ ok: false, message: "Invalid range." }, { status: 400 });

  const feed = await getCalendarFeed(user, start, end);
  // Looking at the calendar keeps it current even without push or a scheduler.
  after(async () => {
    await deliverDueReminders(user.id).catch(() => undefined);
    await refreshStaleCalendars(user.id, { maxAgeMs: 5 * 60_000, budgetMs: 50_000 }).catch(() => undefined);
  });
  return NextResponse.json({ ok: true, ...feed }, { headers: { "Cache-Control": "private, no-store" } });
}
