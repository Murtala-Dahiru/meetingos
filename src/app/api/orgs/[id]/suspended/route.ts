import { NextResponse } from "next/server";
import { z } from "zod";
import { requireTenant, respond, throttle } from "@/lib/server/orgs/http";
import { listSuspended, reactivateMember, removeSuspended, suspendMember } from "@/lib/server/orgs/service";
import { readBody } from "@/lib/server/people/http";

type Params = { params: Promise<{ id: string }> };
const schema = z.object({ userId: z.string().uuid(), action: z.enum(["suspend", "reactivate", "remove"]) });

export async function GET(_request: Request, { params }: Params) {
  const ctx = await requireTenant();
  return ctx instanceof NextResponse ? ctx : respond(await listSuspended(ctx.user.id, (await params).id));
}

export async function POST(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const body = await readBody(request, schema);
  if (body.denied) return body.denied;
  const { userId, action } = body.data;
  const work = { suspend: suspendMember, reactivate: reactivateMember, remove: removeSuspended }[action];
  return respond(await work(ctx.user.id, (await params).id, userId));
}
