import { NextResponse } from "next/server";
import { searchPeople } from "@/lib/server/people/search";
import { getSessionUser } from "@/lib/server/session";

const PRIVATE = { "Cache-Control": "private, no-store" };

/** People the user can invite, from the search every screen uses. Only those with an address the user may know. */
export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Your session has ended. Sign in again." }, { status: 401 });
  const hits = await searchPeople(user, (new URL(request.url).searchParams.get("q") ?? "").slice(0, 80), { take: 12 });
  const people = hits.flatMap((hit) => (hit.email ? [{ emailAddress: hit.email.toLowerCase(), name: hit.name }] : [])).slice(0, 8);
  return NextResponse.json({ ok: true, people }, { headers: PRIVATE });
}
