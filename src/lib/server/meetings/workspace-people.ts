import { prisma } from "@/lib/server/db";
import type { PersonDTO } from "@/lib/workspace/protocol";

/**
 * Everyone in a meeting who can hold something in it: an action, or the
 * facilitator role. Seated people, the organizer, and invited people who have
 * an account.
 */
export async function meetingPeople(meetingRecordId: string): Promise<PersonDTO[]> {
  // Side by side: as one nested read each part would wait for the one before it.
  const [record, seats, invitations, guests] = await Promise.all([
    prisma.meetingRecord.findUnique({ where: { id: meetingRecordId }, select: { user: { select: { id: true, name: true } } } }),
    prisma.meetingParticipant.findMany({
      where: { meetingRoom: { meetingRecordId }, removedAt: null, joinedAt: { not: null } },
      orderBy: { joinedAt: "asc" },
      select: { id: true, userId: true, name: true, role: true },
    }),
    prisma.meetingInvitation.findMany({ where: { meetingRecordId, status: { in: ["pending", "accepted"] } }, select: { email: true } }),
    prisma.eventParticipant.findMany({ where: { event: { meetingRecord: { id: meetingRecordId } } }, select: { emailAddress: true } }),
  ]);
  if (!record) return [];
  const people = new Map<string, PersonDTO>([[record.user.id, { actorId: record.user.id, name: record.user.name, role: "organizer" }]]);
  for (const seat of seats) {
    const actorId = seat.userId ?? `guest:${seat.id}`;
    if (!people.has(actorId)) people.set(actorId, { actorId, name: seat.name, role: seat.role as PersonDTO["role"] });
  }
  const emails = [...invitations.map((item) => item.email), ...guests.map((item) => item.emailAddress)].map((email) => email.toLowerCase());
  if (emails.length > 0) {
    const accounts = await prisma.user.findMany({ where: { email: { in: emails }, emailVerifiedAt: { not: null } }, select: { id: true, name: true }, take: 200 });
    for (const account of accounts) {
      if (!people.has(account.id)) people.set(account.id, { actorId: account.id, name: account.name, role: "invited" });
    }
  }
  return [...people.values()];
}
