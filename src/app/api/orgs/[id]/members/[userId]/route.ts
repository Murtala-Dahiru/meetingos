import { NextResponse } from "next/server";
import { changeMemberRole, removeMember } from "@/lib/server/orgs/service";
import { readJson, requireTenant, respond, throttle } from "@/lib/server/orgs/http";
import { isOrgRole } from "@/lib/server/tenant";

type Params = { params: Promise<{ id: string; userId: string }> };

/** Body: { role: "owner" | "admin" | "member" } */
export async function PATCH(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const { id, userId } = await params;
  const body = await readJson(request);
  if (!isOrgRole(body.role)) {
    return NextResponse.json({ ok: false, code: "invalid", message: "Unknown role." }, { status: 400 });
  }
  return respond(await changeMemberRole(ctx.user.id, id, userId, body.role));
}

/** Removes a member; when userId is the caller's own id, leaves the organization. */
export async function DELETE(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const { id, userId } = await params;
  return respond(await removeMember(ctx.user.id, id, userId));
}
