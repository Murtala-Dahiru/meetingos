import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { ensureSchedulingPreference } from "@/lib/server/calendar/context";
import { prisma } from "@/lib/server/db";

/** The signed-in user's public booking slug (for the calendar quick link). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  }
  const preference = await ensureSchedulingPreference(user.id);
  const hasTypes = await prisma.meetingType.count({ where: { userId: user.id, isActive: true, archivedAt: null, visibility: "public" } });
  return NextResponse.json({ ok: true, slug: hasTypes > 0 ? preference.bookingSlug : null });
}
