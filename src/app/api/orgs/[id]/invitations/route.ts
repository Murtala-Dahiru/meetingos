import { NextResponse } from "next/server";
import { createInvitation, listInvitations } from "@/lib/server/orgs/service";
import { readJson, requireTenant, respond, throttle } from "@/lib/server/orgs/http";
import { appOrigin } from "@/lib/server/auth-http";
import { mailOrganizationInvitation } from "@/lib/server/orgs/invitation-mail";
import { isOrgRole } from "@/lib/server/tenant";

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const { id } = await params;
  return respond(await listInvitations(ctx.user.id, id));
}

/**
 * Body: { email, role }. The invitation is mailed when the app has a mail
 * service. The answer says whether that worked, and carries the one-time link
 * for the admin to share; it is shown once and only its hash is stored.
 */
export async function POST(request: Request, { params }: Params) {
  const ctx = await requireTenant();
  if (ctx instanceof NextResponse) return ctx;
  const blocked = throttle(request, ctx.user.id);
  if (blocked) return blocked;
  const { id } = await params;
  const body = await readJson(request);
  const role = body.role ?? "member";
  if (!isOrgRole(role)) {
    return NextResponse.json({ ok: false, code: "invalid", message: "Unknown role." }, { status: 400 });
  }
  const result = await createInvitation(ctx.user.id, id, String(body.email ?? ""), role);
  if (!result.ok) return respond(result);
  const inviteUrl = `${appOrigin(request)}/invite/${result.data.token}`;
  const delivery = await mailOrganizationInvitation(ctx.user, id, result.data.invitation, inviteUrl);
  return NextResponse.json(
    {
      ok: true,
      data: {
        invitation: result.data.invitation,
        inviteUrl,
        delivery,
      },
    },
    { status: 201 },
  );
}
