import { after, NextResponse } from "next/server";
import { deliverDueBookingWork } from "@/lib/server/booking/work";
import { completeZoomConnection } from "@/lib/server/conferencing/connections";
import { getSessionUser } from "@/lib/server/session";

export const maxDuration = 60;

/** Return address of Zoom's consent page. */
export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const back = (result: string) => {
    const target = new URL("/calendar/scheduling", process.env.APP_URL ?? request.url);
    target.searchParams.set("tab", "connections");
    target.searchParams.set("zoom", result);
    const response = NextResponse.redirect(target);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
  const user = await getSessionUser();
  if (!user) return back("expired");
  if (query.get("error")) return back(query.get("error") === "access_denied" ? "denied" : "failed");
  const [state, code] = [query.get("state"), query.get("code")];
  if (!state || !code) return back("expired");
  const result = await completeZoomConnection(user.id, { state, code });
  if (!result.ok) return back(result.reason);
  // Bookings that waited for a link get one now.
  after(() => deliverDueBookingWork({ userId: user.id }).catch(() => undefined));
  return back("connected");
}
