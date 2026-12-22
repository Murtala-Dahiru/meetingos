import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { tagCreateSchema, labelKey } from "@/lib/server/people/model";

/** Relationship tags: GET the user's tags, POST create one. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const tags = await prisma.contactTag.findMany({
    where: { userId: user.id },
    orderBy: { label: "asc" },
    include: { _count: { select: { assignments: true } } },
  });
  return NextResponse.json({
    ok: true,
    tags: tags.map((t) => ({ id: t.id, label: t.label, colorToken: t.colorToken, count: t._count.assignments })),
  });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-write:${user.id}`, 40, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  const parsed = tagCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid tag." }, { status: 400 });
  }
  const labelKey_ = labelKey(parsed.data.label);
  const existing = await prisma.contactTag.findUnique({
    where: { userId_labelKey: { userId: user.id, labelKey: labelKey_ } },
    select: { id: true },
  });
  if (existing) return NextResponse.json({ ok: false, code: "conflict", message: "That tag already exists." }, { status: 409 });
  const tag = await prisma.contactTag.create({
    data: { userId: user.id, label: parsed.data.label, labelKey: labelKey_, colorToken: parsed.data.colorToken },
    select: { id: true },
  });
  return NextResponse.json({ ok: true, tagId: tag.id });
}
