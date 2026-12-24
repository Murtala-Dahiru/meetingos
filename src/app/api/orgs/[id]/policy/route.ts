import { NextResponse } from "next/server";
import { requireTenant, respond, throttle } from "@/lib/server/orgs/http";
import { readBody } from "@/lib/server/people/http";
import { orgPolicyPatch, readOrgPolicy, saveOrgPolicy } from "@/lib/server/settings/org-policy";

type Params = { params: Promise<{ id: string }> };

/** Members may read the rules they work under. */
export async function GET(_request: Request, { params }: Params) {
  const ctx = await requireTenant();
  return ctx instanceof NextResponse ? ctx : respond(await readOrgPolicy(ctx.user.id, (await params).id));
}

export async function PATCH(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const body = await readBody(request, orgPolicyPatch);
  return body.denied ?? respond(await saveOrgPolicy(ctx.user.id, (await params).id, body.data));
}
