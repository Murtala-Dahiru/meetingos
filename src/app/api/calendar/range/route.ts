import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { getCalendarList, getRangeOccurrences } from "@/lib/server/calendar/queries";
import { getSyncIssues } from "@/lib/server/calendar/sync";
import { deliverDueReminders } from "@/lib/server/calendar/reminders";

/**
 * Range feed for the calendar client: occurrences (series expanded), the
 * calendar list, and pending sync issues — scoped to the session user.
 */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in to view your calendar." }, { status: 401 });
  }

  const url = new URL(request.url);
  const startParam = url.searchParams.get("start");
  const endParam = url.searchParams.get("end");
  const start = startParam ? new Date(startParam) : new Date();
  const end = endParam
    ? new Date(endParam)
    : new Date(start.getTime() + 42 * 86_400_000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return NextResponse.json({ ok: false, message: "Invalid range." }, { status: 400 });
  }
  // Guard the query window — never load calendar history wholesale.
  const maxSpan = 120 * 86_400_000;
  const safeEnd = end.getTime() - start.getTime() > maxSpan ? new Date(start.getTime() + maxSpan) : end;

  const [occurrences, calendars, syncIssues] = await Promise.all([
    getRangeOccurrences(user.id, start, safeEnd),
    getCalendarList(user.id),
    getSyncIssues(user.id),
  ]);
  await deliverDueReminders(user.id).catch(() => undefined);

  return NextResponse.json({ ok: true, occurrences, calendars, syncIssues });
}
