/**
 * AI access checks for meetings — mirrors the workspace access ladder
 * (organizer → admitted participant → invited member → guest) so AI features
 * never widen access beyond what the UI already allows.
 */

import { provenAddress } from "@/lib/server/address-proof";
import { prisma } from "@/lib/server/db";
import { isActiveOrganizer } from "@/lib/server/tenant";

export interface MeetingAccessResult {
  allowed: boolean;
  role: "organizer" | "host" | "cohost" | "participant" | "guest" | "invitee" | null;
}

export async function canSeeMeeting(
  user: { id: string; email: string },
  meetingRecordId: string,
): Promise<MeetingAccessResult> {
  const record = await prisma.meetingRecord.findUnique({
    where: { id: meetingRecordId },
    select: { userId: true, organizationId: true },
  });
  if (!record) return { allowed: false, role: null };
  if (await isActiveOrganizer(user.id, record)) return { allowed: true, role: "organizer" };

  const participant = await prisma.meetingParticipant.findFirst({
    where: { meetingRoom: { meetingRecordId }, userId: user.id, removedAt: null },
    select: { role: true, userId: true },
  });
  if (participant) {
    if (!participant.userId) return { allowed: true, role: "guest" };
    return { allowed: true, role: participant.role as "host" | "cohost" | "participant" };
  }

  const email = await provenAddress(user.email);
  if (email) {
    const invitation = await prisma.meetingInvitation.findFirst({
      where: { meetingRecordId, email, status: { in: ["pending", "accepted"] } },
      select: { id: true },
    });
    if (invitation) return { allowed: true, role: "invitee" };
  }

  return { allowed: false, role: null };
}
