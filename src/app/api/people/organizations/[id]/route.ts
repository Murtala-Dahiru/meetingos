import { NextResponse } from "next/server";
import { readBody, refuse, reply, signedIn } from "@/lib/server/people/http";
import { organizationUpdateSchema } from "@/lib/server/people/model";
import { deleteOrganization, getOrganizationActivity, updateOrganization } from "@/lib/server/people/organizations";

type Params = { params: Promise<{ id: string }> };

/** Meetings, conversations and commitments with people who work there. */
export async function GET(_request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-sections", 180);
  if (denied) return denied;
  const data = await getOrganizationActivity(user, (await params).id);
  return data ? NextResponse.json({ ok: true, data }) : refuse(404, "Organization not found.", "not-found");
}

export async function PATCH(request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, organizationUpdateSchema);
  return body.denied ?? reply(await updateOrganization(user.id, (await params).id, body.data));
}

export async function DELETE(_request: Request, { params }: Params) {
  const { user, denied } = await signedIn("people-write", 40);
  return denied ?? reply(await deleteOrganization(user.id, (await params).id));
}
