import { NextResponse } from "next/server";
import { listOrgAudit } from "@/lib/server/orgs/service";
import { requireTenant, respond } from "@/lib/server/orgs/http";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  return respond(await listOrgAudit(ctx.user.id, id));
}
