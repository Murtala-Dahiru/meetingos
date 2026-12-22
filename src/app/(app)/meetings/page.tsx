import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/server/db";
import { getTenantContext, organizedMeetingsWhere } from "@/lib/server/tenant";
import { MeetingsHome } from "@/components/meetings/meetings-home";
import { PageContainer, PageHeader } from "@/components/app/page-header";

export const metadata: Metadata = {
  title: "Meetings",
  description: "Native video meetings with agenda, notes, and recording in one place.",
};

export default async function MeetingsPage() {
  const tenant = await getTenantContext();
  if (!tenant) redirect("/sign-in");
  const { user } = tenant;
  // Meetings of the active organization (membership verified by getTenantContext).
  const orgId = tenant.organization.id;

  const now = new Date();
  const [upcomingRecords, pastRecords, personalRecord] = await Promise.all([
    prisma.meetingRecord.findMany({
      where: { organizationId: orgId, userId: user.id, status: "scheduled", scheduledStartUtc: { gte: now } },
      include: { room: { select: { status: true } }, calendarEvent: { include: { participants: true } } },
      orderBy: { scheduledStartUtc: "asc" },
      take: 25,
    }),
    prisma.meetingRecord.findMany({
      where: {
        organizationId: orgId,
        userId: user.id,
        OR: [{ status: { not: "scheduled" } }, { scheduledStartUtc: { lt: now } }],
      },
      include: { room: { select: { status: true } }, calendarEvent: { include: { participants: true } } },
      orderBy: { scheduledStartUtc: "desc" },
      take: 25,
    }),
    // Personal meeting link: the user's stable personal-room record.
    prisma.meetingRecord.findFirst({
      where: { ...organizedMeetingsWhere(user.id), purpose: "personal-room" },
      orderBy: { createdAt: "asc" },
    }),
  ]);

  const toView = (record: (typeof upcomingRecords)[number]) => ({
    id: record.id,
    title: record.title,
    purpose: record.purpose,
    status: record.status,
    startUtc: record.scheduledStartUtc?.toISOString() ?? null,
    agenda: JSON.parse(record.agendaJson) as string[],
    participants:
      record.calendarEvent?.participants
        .filter((participant) => participant.role !== "organizer")
        .map((participant) => ({ name: participant.name, email: participant.emailAddress, rsvp: participant.rsvp })) ?? [],
    hasLiveRoom: Boolean(record.room),
    roomStatus: record.room?.status ?? null,
  });

  return (
    <PageContainer>
      <PageHeader
        title="Meetings"
        description="Native video meetings — start instantly, join from anywhere, and keep every conversation connected."
      />
      <MeetingsHome
        upcoming={upcomingRecords.map(toView)}
        past={pastRecords.map(toView)}
        personalJoinPath={`/meetings/join/${personalRecord?.id ?? "personal"}`}
      />
    </PageContainer>
  );
}
