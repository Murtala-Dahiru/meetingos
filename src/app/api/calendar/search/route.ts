import { NextResponse } from "next/server";
import { searchEvents } from "@/lib/server/calendar/queries";
import { getSessionUser } from "@/lib/server/session";

/** Events of the signed-in user that match `q`. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Your session has ended. Sign in again." }, { status: 401 });
  const events = await searchEvents(user.id, new URL(request.url).searchParams.get("q") ?? "");
  return NextResponse.json({ ok: true, events }, { headers: { "Cache-Control": "private, no-store" } });
}
