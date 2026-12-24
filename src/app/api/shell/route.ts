import { NextResponse } from "next/server";
import { getUpcomingOccurrences } from "@/lib/server/calendar/queries";
import { getInboxSnapshotForHome } from "@/lib/server/inbox/queries";
import { getSessionUser } from "@/lib/server/session";

/**
 * GET /api/shell: the two facts the navigation shows on every page, read
 * through the calendar's and inbox's own user-scoped queries.
 *   next   → the event running now or starting next, within a day
 *   unread → unread conversations
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });

  const now = Date.now();
  const [views, inbox] = await Promise.all([
    getUpcomingOccurrences(user.id, new Date(now - 12 * 3_600_000), 40).catch(() => []),
    getInboxSnapshotForHome(user.id).catch(() => null),
  ]);
  const next = views.find(
    (view) =>
      !view.isAllDay &&
      view.status !== "cancelled" &&
      new Date(view.endUtc).getTime() > now &&
      new Date(view.startUtc).getTime() < now + 24 * 3_600_000,
  );
  return NextResponse.json(
    {
      ok: true,
      unread: inbox?.unreadCount ?? 0,
      next: next
        ? {
            id: next.id,
            occurrenceStartUtc: next.occurrenceStartUtc,
            title: next.title,
            startUtc: next.startUtc,
            endUtc: next.endUtc,
            meetingRecordId: next.meetingRecordId,
          }
        : null,
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
