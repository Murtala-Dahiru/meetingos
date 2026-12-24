import { NextResponse } from "next/server";
import { personContext } from "@/lib/server/people/actions";
import { refuse, signedIn } from "@/lib/server/people/http";
import { personCard } from "@/lib/server/people/person";

/**
 * The profile card: ?ref=…&name=… . With context=1, the last contact and the
 * next meeting instead. An account the viewer doesn't know answers exactly
 * like one that doesn't exist.
 */
export async function GET(request: Request) {
  const { user, denied } = await signedIn("people-card", 240);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  const ref = query.get("ref") ?? "";
  const data = query.get("context") === "1" ? await personContext(user, ref) : await personCard(user, ref, (query.get("name") ?? "").slice(0, 120));
  return data ? NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "private, no-store" } }) : refuse(404, "This profile isn't available to you.", "not-found");
}
