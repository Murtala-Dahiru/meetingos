import { NextResponse } from "next/server";
import { readJson, requireTenant, throttle } from "@/lib/server/orgs/http";
import { ACTIVE_ORG_COOKIE, getMembership } from "@/lib/server/tenant";
import { AUTH_COOKIE_OPTIONS } from "@/lib/server/supabase";
import { writeAudit } from "@/lib/server/audit";

/** Switches the active organization — only to one the caller belongs to. */
export async function POST(request: Request) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const body = await readJson(request);
  const organizationId = typeof body.organizationId === "string" ? body.organizationId : "";
  const membership = await getMembership(ctx.user.id, organizationId);
  if (!membership) {
    await writeAudit({ userId: ctx.user.id, action: "org.switch", outcome: "denied" });
    return NextResponse.json({ ok: false, code: "not-found", message: "Organization not found." }, { status: 404 });
  }
  const response = NextResponse.json({ ok: true, data: membership });
  response.cookies.set(ACTIVE_ORG_COOKIE, membership.organizationId, AUTH_COOKIE_OPTIONS);
  return response;
}
