import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { MeetingRoomClient } from "@/components/meetings/meeting-room-client";

export const metadata: Metadata = {
  title: "Join meeting",
  description: "Join a MeetingOS video meeting.",
};

/**
 * The join screen — pre-join (device preview, name, passcode) → live room.
 * Open to guests (display-name identity, cookie-signed) and members alike;
 * the actual authorization happens server-side in /api/meetings/join.
 */
export default async function JoinMeetingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;

  const record = await prisma.meetingRecord.findUnique({
    where: { id },
    include: {
      user: { select: { name: true } },
      room: { select: { status: true, endedAt: true } },
      accessPolicy: { select: { passcodeHash: true, waitingRoomEnabled: true } },
    },
  });
  if (!record) notFound();

  const user = await getSessionUser();

  return (
    <MeetingRoomClient
      meetingId={record.id}
      meetingTitle={record.title}
      hostName={record.user.name}
      scheduledStartUtc={record.scheduledStartUtc?.toISOString() ?? null}
      isGuest={!user}
      initialDisplayName={user?.name ?? ""}
      requiresPasscode={Boolean(record.accessPolicy?.passcodeHash)}
      waitingRoomEnabled={record.accessPolicy?.waitingRoomEnabled ?? true}
    />
  );
}
