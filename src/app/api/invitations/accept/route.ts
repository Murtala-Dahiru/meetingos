import { NextResponse } from "next/server";
import { acceptInvitation } from "@/lib/server/orgs/service";
import { readJson, requireTenant, respond } from "@/lib/server/orgs/http";
import { limited } from "@/lib/server/auth-http";
import { ACTIVE_ORG_COOKIE } from "@/lib/server/tenant";
import { AUTH_COOKIE_OPTIONS } from "@/lib/server/supabase";

/** Body: { token }. Accepts for the signed-in user and switches to the organization. */
export async function POST(request: Request) {
  const blocked = limited(request, "invitation-accept", 10);
  if (blocked) return blocked;
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const body = await readJson(request);
  const token = typeof body.token === "string" ? body.token : "";
  if (token.length < 20 || token.length > 200) {
    return NextResponse.json({ ok: false, code: "not-found", message: "This invitation link isn't valid." }, { status: 404 });
  }
  const result = await acceptInvitation(ctx.user, token);
  const response = respond(result);
  if (result.ok) response.cookies.set(ACTIVE_ORG_COOKIE, result.data.organizationId, AUTH_COOKIE_OPTIONS);
  return response;
}
