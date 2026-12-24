import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { isTranscribed, meetingFor } from "@/lib/server/meetings/authorization";
import { identityOf, sendSignal } from "@/lib/server/meetings/livekit";
import { rateLimit } from "@/lib/server/rate-limit";

/**
 * POST /api/meetings/[id]/captions — what the caller just said, as text from
 * their own browser. Always in the caller's own name, only while a host
 * keeps a transcript, and only while they are in the room. Whole sentences
 * are stored; growing ones are only shown.
 */

const bodySchema = z.object({
  id: z.string().uuid(),
  text: z.string().trim().min(1).max(2000),
  final: z.boolean(),
});

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, code: "invalid" }, { status: 400 });
  const { ctx, access } = (await meetingFor((await params).id)) ?? {};
  if (!ctx?.room || ctx.room.status !== "active") return NextResponse.json({ ok: false, code: "not-live" }, { status: 409 });
  const participant = access?.participant;
  if (!participant || participant.leftAt) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  if (!rateLimit(`meetings-captions:${participant.id}`, 40, 20_000).allowed) return NextResponse.json({ ok: false, code: "rate-limited" }, { status: 429 });
  const [transcribed, rules] = await Promise.all([isTranscribed(ctx.room.id), getOrgPolicy(ctx.organizationId)]);
  if (!transcribed || !rules.allowTranscription) return NextResponse.json({ ok: false, code: "off" }, { status: 409 });
  const { id, text, final } = parsed.data;
  if (final) {
    const first = await prisma.meetingParticipant.findFirst({ where: { meetingRoomId: ctx.room.id, joinedAt: { not: null } }, orderBy: { joinedAt: "asc" }, select: { joinedAt: true } });
    const offset = Math.max(0, Date.now() - (first?.joinedAt?.getTime() ?? Date.now()));
    await prisma.meetingTranscript.create({ data: { meetingRoomId: ctx.room.id, participantId: participant.id, offsetMs: BigInt(offset), text, final: true } });
  }
  const identity = identityOf(participant.id);
  await sendSignal(ctx.room.providerRoomId, { kind: "caption", id: `${identity}:${id}`, from: identity, name: participant.name, text, final });
  return NextResponse.json({ ok: true });
}
