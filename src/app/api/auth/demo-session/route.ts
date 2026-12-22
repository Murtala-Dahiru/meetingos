import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";

/**
 * Reports whether the current session belongs to the Demo Mode identity.
 * The client badge shows only when this returns demo: true — nothing about
 * other users is ever exposed.
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, demo: false }, { status: 401 });
  }
  return NextResponse.json({
    ok: true,
    demo: process.env.DEMO_MODE_ENABLED === "true" && user.email === "demo@meetingos.dev",
  });
}
