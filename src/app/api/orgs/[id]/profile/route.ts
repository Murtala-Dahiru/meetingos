import { NextResponse } from "next/server";
import { requireTenant, respond, throttle } from "@/lib/server/orgs/http";
import { readBody } from "@/lib/server/people/http";
import { getOrgProfile, orgProfilePatch, saveOrgProfile } from "@/lib/server/settings/organization";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const ctx = await requireTenant();
  return ctx instanceof NextResponse ? ctx : respond(await getOrgProfile(ctx.user.id, (await params).id));
}

export async function PATCH(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const body = await readBody(request, orgProfilePatch);
  return body.denied ?? respond(await saveOrgProfile(ctx.user.id, (await params).id, body.data));
}
