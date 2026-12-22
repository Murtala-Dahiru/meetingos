import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { prisma } from "@/lib/server/db";

/**
 * /api/ai/conversations — Copilot conversation list (GET).
 * /api/ai/conversations/[id] — history (GET), delete (DELETE), rename (PATCH).
 */

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const conversations = await prisma.aiConversation.findMany({
    where: { userId: user.id },
    orderBy: { updatedAt: "desc" },
    take: 40,
    select: {
      id: true,
      title: true,
      contextType: true,
      contextId: true,
      updatedAt: true,
      _count: { select: { messages: true } },
    },
  });
  return NextResponse.json({ ok: true, conversations });
}

const renameSchema = z.object({ title: z.string().min(1).max(120) });

export async function PATCH(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const parsed = renameSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return NextResponse.json({ ok: false, message: "Missing id." }, { status: 400 });
  const updated = await prisma.aiConversation.updateMany({
    where: { id, userId: user.id },
    data: { title: parsed.data.title },
  });
  if (updated.count === 0) {
    return NextResponse.json({ ok: false, message: "Conversation not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const limit = rateLimit(`ai-conv-delete:${user.id}`, 30, 60_000);
  if (!limit.allowed) {
    return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  }
  const url = new URL(request.url);
  const id = url.searchParams.get("id");
  if (!id) return NextResponse.json({ ok: false, message: "Missing id." }, { status: 400 });
  const deleted = await prisma.aiConversation.deleteMany({ where: { id, userId: user.id } });
  if (deleted.count === 0) {
    return NextResponse.json({ ok: false, message: "Conversation not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
