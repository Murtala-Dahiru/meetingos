import { NextResponse } from "next/server";
import { PART_NAMES, type HomeReply, type PartName } from "@/lib/home/model";
import { homeContext } from "@/lib/server/home/context";
import { loadPart, viewerOf } from "@/lib/server/home";
import { rateLimit } from "@/lib/server/rate-limit";
import { getTenantContext } from "@/lib/server/tenant";

/**
 * GET /api/home?parts=day,focus: the same parts the page renders, to bring it
 * up to date without loading it again. Who is asking and for which
 * organization comes from the session, never from the address.
 */
export async function GET(request: Request) {
  const tenant = await getTenantContext();
  if (!tenant) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`home:${tenant.user.id}`, 60, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests. Try again in a moment." }, { status: 429 });

  const asked = new URL(request.url).searchParams.get("parts")?.split(",");
  const names = asked ? PART_NAMES.filter((name) => asked.includes(name)) : [...PART_NAMES];
  if (names.length === 0) return NextResponse.json({ ok: false, message: "Unknown part." }, { status: 400 });

  const now = new Date();
  const context = homeContext(viewerOf(tenant), now);
  const load = async <K extends PartName>(name: K) => [name, await loadPart(name, context)] as const;
  const parts = Object.fromEntries(await Promise.all(names.map(load))) as HomeReply;
  return NextResponse.json({ ok: true, nowIso: now.toISOString(), organizationId: tenant.organization.id, parts }, { headers: { "Cache-Control": "no-store" } });
}
