import { after, NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { completeConnection } from "@/lib/server/inbox/accounts";
import { isOAuthProvider } from "@/lib/server/inbox/providers/oauth";
import { ensureWatch } from "@/lib/server/inbox/providers/watch";
import { runSync } from "@/lib/server/inbox/sync";
import { getSessionUser } from "@/lib/server/session";

export const maxDuration = 60;

/** Return address of the provider's consent page. */
export async function GET(request: Request, context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  const query = new URL(request.url).searchParams;
  const back = (result: string) => {
    const target = new URL("/inbox", process.env.APP_URL ?? request.url);
    target.searchParams.set("connect", result);
    if (isOAuthProvider(provider)) target.searchParams.set("provider", provider);
    const response = NextResponse.redirect(target);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
    return response;
  };

  if (!isOAuthProvider(provider)) return back("failed");
  const user = await getSessionUser();
  if (!user) return back("expired");
  if (query.get("error")) return back(query.get("error") === "access_denied" ? "denied" : "failed");
  const [state, code] = [query.get("state"), query.get("code")];
  if (!state || !code) return back("expired");

  const result = await completeConnection(user.id, provider, { state, code });
  if (!result.ok) return back(result.reason);

  // The first import continues after the redirect; the open Inbox resumes it
  // if the time limit is reached.
  after(async () => {
    const account = await prisma.connectedAccount.findUnique({ where: { id: result.accountId } });
    if (!account) return;
    await runSync(account, account.lastSyncAt ? "incremental" : "initial");
    await ensureWatch(account).catch(() => undefined);
  });
  return back("connected");
}
