import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { createOrganization, listOrganizations } from "@/lib/server/people/organizations";
import { organizationCreateSchema } from "@/lib/server/people/model";

/** Contact organizations: GET the user's directory, POST create one. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const organizations = await listOrganizations(user.id);
  return NextResponse.json({ ok: true, organizations });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-write:${user.id}`, 40, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  const parsed = organizationCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid organization." }, { status: 400 });
  }
  const result = await createOrganization(user.id, parsed.data);
  if (!result.ok) return NextResponse.json(result, { status: result.code === "conflict" ? 409 : 400 });
  return NextResponse.json({ ok: true, organizationId: result.id });
}
