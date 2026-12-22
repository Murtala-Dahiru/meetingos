import { NextResponse } from "next/server";
import { z } from "zod";
import { getSessionUser } from "@/lib/server/session";
import { prisma } from "@/lib/server/db";

/**
 * POST /api/ai/feedback — rate an assistant message (thumb up/down + note).
 * Feedback is scoped to the message's conversation owner.
 */
const schema = z.object({
  messageId: z.string().min(1),
  feedback: z.enum(["up", "down"]),
  note: z.string().max(500).optional(),
});

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: "Invalid request." }, { status: 400 });
  }

  const message = await prisma.aiMessage.findUnique({
    where: { id: parsed.data.messageId },
    select: { id: true, conversation: { select: { userId: true } } },
  });
  if (!message || message.conversation.userId !== user.id) {
    return NextResponse.json({ ok: false, message: "Message not found." }, { status: 404 });
  }

  await prisma.aiMessage.update({
    where: { id: message.id },
    data: { feedback: parsed.data.feedback, feedbackNote: parsed.data.note ?? null },
  });
  await prisma.aiActivity.create({
    data: {
      userId: user.id,
      feature: "copilot",
      action: `feedback-${parsed.data.feedback}`,
      detailJson: JSON.stringify({ messageId: message.id }),
    },
  }).catch(() => {});
  return NextResponse.json({ ok: true });
}
