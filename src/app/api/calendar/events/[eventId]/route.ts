import { NextResponse } from "next/server";
import { getEventDetail } from "@/lib/server/calendar/queries";
import { getSessionUser } from "@/lib/server/session";

/** One event as the signed-in user may see it; `at` picks a date of a series. */
export async function GET(request: Request, { params }: { params: Promise<{ eventId: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Your session has ended. Sign in again." }, { status: 401 });
  const at = new URL(request.url).searchParams.get("at");
  if (at !== null && Number.isNaN(Date.parse(at))) return NextResponse.json({ ok: false, message: "Invalid date." }, { status: 400 });
  const event = await getEventDetail(user.id, (await params).eventId, at, user.email);
  if (!event) return NextResponse.json({ ok: false, message: "That event isn't available." }, { status: 404 });
  return NextResponse.json({ ok: true, event }, { headers: { "Cache-Control": "private, no-store" } });
}
