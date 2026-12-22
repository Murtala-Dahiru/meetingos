import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { getTodaySnapshot } from "@/lib/server/home/today";

/**
 * /api/home/today — the full Home snapshot for background refresh. The page
 * server-renders the same service; this endpoint lets the client refresh
 * without a navigation (e.g., after a mutation or window refocus).
 */
export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  try {
    const snapshot = await getTodaySnapshot({ id: user.id, email: user.email, name: user.name });
    return NextResponse.json({ ok: true, snapshot });
  } catch (error) {
    console.error("home today snapshot failed", error);
    return NextResponse.json({ ok: false, message: "Could not load your day." }, { status: 500 });
  }
}
