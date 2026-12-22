import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";

/**
 * GET /api/ai/conversations/[id] — full history of one Copilot conversation
 * (messages with their citation registries, for source cards on replay).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const { id } = await params;
  const conversation = await prisma.aiConversation.findFirst({
    where: { id, userId: user.id },
    include: {
      messages: { orderBy: { createdAt: "asc" } },
    },
  });
  if (!conversation) {
    return NextResponse.json({ ok: false, message: "Conversation not found." }, { status: 404 });
  }
  return NextResponse.json({
    ok: true,
    conversation: {
      id: conversation.id,
      title: conversation.title,
      contextType: conversation.contextType,
      contextId: conversation.contextId,
      updatedAt: conversation.updatedAt,
      messages: conversation.messages.map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        citations: safeJson(m.citationsJson),
        engine: m.engine,
        feedback: m.feedback,
        createdAt: m.createdAt,
      })),
    },
  });
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}
