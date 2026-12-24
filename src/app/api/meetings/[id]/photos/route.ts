import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { photosOf, visibleTo } from "@/lib/server/communicate/photos";
import { getRoomAccess, loadMeetingContext } from "@/lib/server/meetings/authorization";
import { personRefs } from "@/lib/server/people/person";

/**
 * GET /api/meetings/[id]/photos — the profile pictures of the people in the
 * room, for the caller: only of those whose picture they may see elsewhere
 * too. "people" leads to the profiles of those they know, by username. Guests
 * get neither, and nobody learns an account's id from this.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await loadMeetingContext((await params).id);
  if (!ctx) return NextResponse.json({ ok: false, code: "not-found" }, { status: 404 });
  const { requester, participant, authority } = await getRoomAccess(ctx);
  if (!participant && !authority) return NextResponse.json({ ok: false, code: "forbidden" }, { status: 403 });
  if (!requester.userId || !ctx.room) return NextResponse.json({ ok: true, photos: {}, people: {} });
  const [seats, seen] = await Promise.all([
    prisma.meetingParticipant.findMany({ where: { meetingRoomId: ctx.room.id, removedAt: null, userId: { not: null } }, select: { id: true, userId: true } }),
    prisma.meetingParticipant.findMany({ where: { meetingRoomId: ctx.room.id, removedAt: null, user: visibleTo(requester.userId) }, select: { userId: true } }),
  ]);
  const [photos, refs] = await Promise.all([photosOf(seen.flatMap((seat) => seat.userId ?? [])), personRefs(requester.userId, seats.map((seat) => seat.userId))]);
  const bySeat = (values: Map<string, string>) => Object.fromEntries(seats.flatMap((seat) => (values.has(seat.userId!) ? [[seat.id, values.get(seat.userId!)!]] : [])));
  return NextResponse.json({ ok: true, photos: bySeat(photos), people: bySeat(refs) });
}
