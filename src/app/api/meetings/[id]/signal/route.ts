import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { HAND_ATTRIBUTE, REACTIONS } from "@/lib/meetings/signals";
import { getRoomAccess, loadMeetingContext } from "@/lib/server/meetings/authorization";
import { identityOf, sendSignal, updateProviderParticipant } from "@/lib/server/meetings/livekit";
import { rateLimit } from "@/lib/server/rate-limit";

/** POST /api/meetings/[id]/signal — reactions and raised hands, in the caller's own name only. */

const bodySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("reaction"), emoji: z.enum(REACTIONS) }),
  z.object({ kind: z.literal("hand"), raised: z.boolean() }),
]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, code: "invalid" }, { status: 400 });
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx?.room || ctx.room.status !== "active") return NextResponse.json({ ok: false, code: "not-live" }, { status: 409 });
  const { participant } = await getRoomAccess(ctx);
  if (!participant || participant.leftAt) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  if (!rateLimit(`meetings-signal:${participant.id}`, 12, 10_000).allowed) {
    return NextResponse.json({ ok: false, code: "rate-limited" }, { status: 429 });
  }
  const identity = identityOf(participant.id);
  if (parsed.data.kind === "reaction") {
    await sendSignal(ctx.room.providerRoomId, {
      kind: "reaction",
      id: randomUUID(),
      emoji: parsed.data.emoji,
      from: identity,
      name: participant.name,
    });
  } else {
    try {
      await updateProviderParticipant(ctx.room.providerRoomId, identity, {
        attributes: { [HAND_ATTRIBUTE]: parsed.data.raised ? String(Date.now()) : "" },
      });
    } catch {
      return NextResponse.json({ ok: false, code: "media-error" }, { status: 502 });
    }
  }
  return NextResponse.json({ ok: true });
}
