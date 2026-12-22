import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { updateOrganization } from "@/lib/server/people/organizations";
import { organizationUpdateSchema } from "@/lib/server/people/model";

/** Update one contact organization (ownership-scoped). */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-write:${user.id}`, 40, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  const { id } = await params;
  const parsed = organizationUpdateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid update." }, { status: 400 });
  }
  const result = await updateOrganization(user.id, id, parsed.data);
  if (!result.ok) return NextResponse.json(result, { status: result.code === "not-found" ? 404 : 400 });
  return NextResponse.json({ ok: true });
}
