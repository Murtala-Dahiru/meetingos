import { NextResponse } from "next/server";
import { loadPerson } from "@/lib/server/people/person";
import { refuse, signedIn } from "@/lib/server/people/http";
import { TIMELINE_EVENT_TYPES } from "@/lib/server/people/model";
import { getRelationshipTimeline } from "@/lib/server/people/timeline";

const dateOf = (value: string | null) => {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};

/** History with one person: ?types=email,meeting&from=&to=&cursor= */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { user, denied } = await signedIn("people-timeline", 90);
  if (denied) return denied;
  const subject = await loadPerson(user, decodeURIComponent((await params).id));
  if (!subject) return refuse(404, "Contact not found.", "not-found");
  const query = new URL(request.url).searchParams;
  const asked = (query.get("types") ?? "").split(",");
  const page = await getRelationshipTimeline(user, subject, {
    types: TIMELINE_EVENT_TYPES.filter((type) => asked.includes(type)),
    from: dateOf(query.get("from")),
    to: dateOf(query.get("to")),
    cursor: query.get("cursor"),
  });
  return NextResponse.json({ ok: true, ...page });
}
