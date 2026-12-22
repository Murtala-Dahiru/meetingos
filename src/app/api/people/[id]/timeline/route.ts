import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { getRelationshipTimeline } from "@/lib/server/people/timeline";
import { TIMELINE_EVENT_TYPES, type TimelineEventType } from "@/lib/server/people/model";

/** Relationship timeline with event-type filters, date range and cursor pagination. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-timeline:${user.id}`, 60, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  const { id } = await params;

  const url = new URL(request.url);
  const typesParam = (url.searchParams.get("types") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter((t): t is TimelineEventType => (TIMELINE_EVENT_TYPES as readonly string[]).includes(t));
  const fromParam = url.searchParams.get("from");
  const toParam = url.searchParams.get("to");
  const before = url.searchParams.get("before");
  const limitParam = Number.parseInt(url.searchParams.get("limit") ?? "30", 10) || 30;

  const page = await getRelationshipTimeline(user, id, {
    types: typesParam.length ? typesParam : undefined,
    from: fromParam ? new Date(fromParam) : null,
    to: toParam ? new Date(toParam) : null,
    before,
    limit: limitParam,
  });
  if (!page) return NextResponse.json({ ok: false, message: "Contact not found." }, { status: 404 });
  return NextResponse.json({ ok: true, ...page });
}
