import { NextResponse } from "next/server";
import { revokeInvitation } from "@/lib/server/orgs/service";
import { requireTenant, respond, throttle } from "@/lib/server/orgs/http";

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string; invitationId: string }> }) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const { id, invitationId } = await params;
  return respond(await revokeInvitation(ctx.user.id, id, invitationId));
}
