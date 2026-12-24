import { NextResponse } from "next/server";
import { addDaysInZone } from "@/lib/calendar/tz";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { getConflicts } from "@/lib/server/calendar/queries";
import { getSessionUser } from "@/lib/server/session";

/** Overlapping commitments of the signed-in user in the next seven days. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Your session has ended. Sign in again." }, { status: 401 });
  const { timeZone } = await ensureSchedulingPreference(user.id);
  const now = new Date();
  const conflicts = await getConflicts(user.id, now, addDaysInZone(now, 7, timeZone));
  return NextResponse.json({ ok: true, conflicts: conflicts.slice(0, 20) }, { headers: { "Cache-Control": "private, no-store" } });
}
