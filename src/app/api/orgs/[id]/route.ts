import { NextResponse } from "next/server";
import { deleteOrganization, renameOrganization } from "@/lib/server/orgs/service";
import { readJson, requireTenant, respond, throttle } from "@/lib/server/orgs/http";

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const { id } = await params;
  const body = await readJson(request);
  return respond(await renameOrganization(ctx.user.id, id, String(body.name ?? "")));
}

/** Body: { confirmName } — must equal the organization's name. */
export async function DELETE(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const { id } = await params;
  const body = await readJson(request);
  return respond(await deleteOrganization(ctx.user.id, id, String(body.confirmName ?? "")));
}
