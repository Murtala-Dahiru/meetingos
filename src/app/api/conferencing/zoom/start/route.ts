import { NextResponse } from "next/server";
import { oauthConfigured, startAuthorization } from "@/lib/server/inbox/providers/oauth";
import { rateLimit } from "@/lib/server/rate-limit";
import { getSessionUser } from "@/lib/server/session";

/** Starts connecting Zoom. Returns the address of Zoom's consent page. */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  if (!oauthConfigured("zoom")) return NextResponse.json({ ok: false, message: "Zoom isn't set up on this server yet." }, { status: 503 });
  if (!rateLimit(`zoom-oauth:${user.id}`, 10, 10 * 60_000).allowed) {
    return NextResponse.json({ ok: false, message: "Too many attempts. Try again in a few minutes." }, { status: 429 });
  }
  return NextResponse.json({ ok: true, url: await startAuthorization(user.id, "zoom", null) });
}
