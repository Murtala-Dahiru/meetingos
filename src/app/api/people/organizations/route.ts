import { NextResponse } from "next/server";
import { readBody, reply, signedIn } from "@/lib/server/people/http";
import { organizationCreateSchema } from "@/lib/server/people/model";
import { createOrganization, listOrganizations } from "@/lib/server/people/organizations";

export async function GET(request: Request) {
  const { user, denied } = await signedIn("people-list", 120);
  if (denied) return denied;
  const query = new URL(request.url).searchParams;
  const result = await listOrganizations(user.id, {
    q: query.get("q"),
    tagId: query.get("tag"),
    archived: query.get("archived") === "1",
    page: Number.parseInt(query.get("page") ?? "1", 10) || 1,
  });
  return NextResponse.json({ ok: true, ...result });
}

export async function POST(request: Request) {
  const { user, denied } = await signedIn("people-write", 40);
  if (denied) return denied;
  const body = await readBody(request, organizationCreateSchema);
  return body.denied ?? reply(await createOrganization(user.id, body.data));
}
