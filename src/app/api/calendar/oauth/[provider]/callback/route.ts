import { after, NextResponse } from "next/server";
import { completeCalendarConnection } from "@/lib/server/calendar/connections";
import { syncCalendarAccount } from "@/lib/server/calendar/sync";
import { ensureCalendarWatches } from "@/lib/server/calendar/watch";
import { getSessionUser } from "@/lib/server/session";

export const maxDuration = 60;

/** Return address of the provider's consent page. */
export async function GET(request: Request, context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  const query = new URL(request.url).searchParams;
  const known = provider === "google" || provider === "outlook";
  const back = (result: string) => {
    const target = new URL("/calendar", process.env.APP_URL ?? request.url);
    target.searchParams.set("connect", result);
    if (known) target.searchParams.set("provider", provider);
    const response = NextResponse.redirect(target);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  if (!known) return back("failed");
  const user = await getSessionUser();
  if (!user) return back("expired");
  if (query.get("error")) return back(query.get("error") === "access_denied" ? "denied" : "failed");
  const [state, code] = [query.get("state"), query.get("code")];
  if (!state || !code) return back("expired");

  const result = await completeCalendarConnection(user.id, provider, { state, code });
  if (!result.ok) return back(result.reason);
  after(async () => {
    await syncCalendarAccount(user.id, result.account.id, "initial");
    await ensureCalendarWatches(result.account).catch(() => undefined);
  });
  return back("connected");
}
