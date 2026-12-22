import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { meetingPrepSummary } from "@/lib/server/calendar/ai";
import { clientIp, rateLimit } from "@/lib/server/rate-limit";

/** Grounded meeting-preparation brief for the event drawer's Prepare panel. */
export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in to use preparation." }, { status: 401 });
  }
  const limit = rateLimit(`cal-prep:${clientIp(request)}:${user.id}`, 12, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Slow down a moment." }, { status: 429 });
  }

  let payload: { eventId?: string };
  try {
    payload = (await request.json()) as { eventId?: string };
  } catch {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
  if (!payload.eventId) {
    return NextResponse.json({ ok: false, message: "Missing event." }, { status: 400 });
  }

  const result = await meetingPrepSummary(user.id, payload.eventId);
  if (!result.ok) {
    return NextResponse.json({ ok: false, message: result.message }, { status: 404 });
  }
  return NextResponse.json({ ok: true, summary: result.summary, sections: result.sections });
}
