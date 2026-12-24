import { NextResponse } from "next/server";
import { completeAddressBook, isAddressBook } from "@/lib/server/people/address-books";
import { getSessionUser } from "@/lib/server/session";

export const maxDuration = 60;

/** Return address of the provider's consent page. Connecting imports nothing. */
export async function GET(request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const provider = `${(await params).provider}-contacts`;
  const query = new URL(request.url).searchParams;
  const back = (result: string) => {
    const target = new URL("/people/import", process.env.APP_URL ?? request.url);
    target.searchParams.set("connection", result);
    if (isAddressBook(provider)) target.searchParams.set("provider", provider);
    const response = NextResponse.redirect(target);
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
  if (!isAddressBook(provider)) return back("failed");
  const user = await getSessionUser();
  if (!user) return back("expired");
  if (query.get("error")) return back(query.get("error") === "access_denied" ? "denied" : "failed");
  const [state, code] = [query.get("state"), query.get("code")];
  if (!state || !code) return back("expired");
  const result = await completeAddressBook(user.id, provider, { state, code });
  return back(result.ok ? "connected" : result.reason);
}
