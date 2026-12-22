import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import {
  resolveWorkspaceViewer,
  resolveWorkspaceAccess,
  WorkspaceAccessError,
} from "@/lib/server/meetings/workspace-access";

/**
 * The Meeting Passport — the persistent context of one meeting (or its
 * recurring series): what this meeting is about, what happened previously,
 * what remains unresolved, and what needs a decision.
 *
 * Permission boundary: previous occurrences are visible to members only —
 * a guest of today's session never sees earlier confidential meetings.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id: meetingRecordId } = await params;
  try {
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(meetingRecordId, viewer);
    const record = await prisma.meetingRecord.findUniqueOrThrow({
      where: { id: meetingRecordId },
      include: {
        user: { select: { id: true, name: true } },
        room: {
          select: {
            participants: { where: { removedAt: null }, orderBy: { joinedAt: "asc" } },
          },
        },
      },
    });

    // --- previous occurrences (members only) -------------------------------
    const canSeeHistory = !permissions.isGuest;
    const previous = canSeeHistory && record.seriesId
      ? await prisma.meetingRecord.findMany({
          where: {
            seriesId: record.seriesId,
            organizationId: record.organizationId,
            id: { not: record.id },
            scheduledStartUtc: record.scheduledStartUtc
              ? { lt: record.scheduledStartUtc }
              : undefined,
          },
          orderBy: { scheduledStartUtc: "desc" },
          take: 5,
          include: {
            outcome: true,
            decisions: { where: { status: { in: ["approved", "deferred"] } } },
            actions: true,
          },
        })
      : [];

    const previousSummaries = previous.map((occurrence) => ({
      id: occurrence.id,
      title: occurrence.title,
      occurredAt: occurrence.scheduledStartUtc?.toISOString() ?? occurrence.createdAt.toISOString(),
      status: occurrence.status,
      summary: occurrence.outcome?.summary ?? "",
      decisions: occurrence.decisions.map((decision) => ({
        id: decision.id,
        title: decision.title,
        status: decision.status,
      })),
      openActions: occurrence.actions.filter((action) => action.status !== "completed" && action.status !== "cancelled").length,
    }));

    // --- cross-meeting continuity: unfinished actions from earlier in the series
    const openCommitments = canSeeHistory && record.seriesId
      ? await prisma.meetingAction.findMany({
          where: {
            meetingRecord: { seriesId: record.seriesId, id: { not: record.id } },
            status: { in: ["proposed", "assigned", "accepted", "blocked"] },
          },
          orderBy: { dueAt: "asc" },
          take: 30,
          include: { meetingRecord: { select: { id: true, title: true, scheduledStartUtc: true } } },
        })
      : [];

    // --- unresolved questions + parked topics from the previous occurrence
    const lastPrevious = previous[0];
    const unresolved = lastPrevious
      ? await prisma.meetingQuestion.findMany({
          where: { meetingRecordId: lastPrevious.id, status: "open" },
          take: 10,
        })
      : [];
    const parked = lastPrevious
      ? await prisma.meetingParkingItem.findMany({
          where: { meetingRecordId: lastPrevious.id, status: "parked" },
          take: 10,
        })
      : [];

    return NextResponse.json({
      ok: true,
      passport: {
        meeting: {
          id: record.id,
          title: record.title,
          purpose: record.purpose,
          status: record.status,
          organizerName: record.user.name,
          organizerId: record.user.id,
          scheduledStartUtc: record.scheduledStartUtc?.toISOString() ?? null,
          seriesId: record.seriesId,
          seriesTitle: null,
          occurrenceIndex: record.occurrenceIndex,
        },
        participants: (record.room?.participants ?? []).map((participant) => ({
          id: participant.id,
          name: participant.name,
          role: participant.role,
          isGuest: participant.userId === null,
        })),
        previousOccurrences: previousSummaries,
        openCommitments: openCommitments.map((action) => ({
          id: action.id,
          title: action.title,
          ownerName: action.ownerName,
          dueAt: action.dueAt?.toISOString() ?? null,
          status: action.status,
          fromMeetingTitle: action.meetingRecord.title,
        })),
        unresolvedQuestions: unresolved.map((question) => ({ id: question.id, text: question.text })),
        carriedParking: parked.map((item) => ({ id: item.id, text: item.text })),
      },
    });
  } catch (error) {
    if (error instanceof WorkspaceAccessError) {
      const status = error.code === "not-found" ? 404 : 403;
      return NextResponse.json({ ok: false, code: error.code, message: error.message }, { status });
    }
    console.error("passport failed", error);
    return NextResponse.json({ ok: false, message: "Couldn't load the passport." }, { status: 500 });
  }
}
