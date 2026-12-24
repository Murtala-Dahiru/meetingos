import { NextResponse } from "next/server";
import { signedIn } from "@/lib/server/people/http";
import { searchPeople } from "@/lib/server/people/search";

/** People by name, username, address, organization, team or title: ?q=&take= */
export async function GET(request: Request) {
  const { user, denied } = await signedIn("people-search", 120);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  const people = await searchPeople(user, query.get("q") ?? "", { take: Number.parseInt(query.get("take") ?? "8", 10) || 8 });
  return NextResponse.json({ ok: true, people }, { headers: { "Cache-Control": "private, no-store" } });
}
