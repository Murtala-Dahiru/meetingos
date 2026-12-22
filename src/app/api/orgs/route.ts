import { NextResponse } from "next/server";
import { createOrganization } from "@/lib/server/orgs/service";
import { readJson, requireTenant, respond, throttle } from "@/lib/server/orgs/http";
import { ACTIVE_ORG_COOKIE } from "@/lib/server/tenant";
import { AUTH_COOKIE_OPTIONS } from "@/lib/server/supabase";

/** The caller's organizations and the active one. */
export async function GET() {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  return NextResponse.json({
    ok: true,
    data: { active: { ...ctx.organization, role: ctx.role }, memberships: ctx.memberships },
  });
}

/** Creates an organization owned by the caller and makes it active. */
export async function POST(request: Request) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const body = await readJson(request);
  const result = await createOrganization(ctx.user.id, String(body.name ?? ""));
  const response = respond(result, 201);
  if (result.ok) response.cookies.set(ACTIVE_ORG_COOKIE, result.data.id, AUTH_COOKIE_OPTIONS);
  return response;
}
