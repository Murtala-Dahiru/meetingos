import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { resolveWorkspaceAccess, resolveWorkspaceViewer, workspaceErrorResponse, WorkspaceAccessError } from "@/lib/server/meetings/workspace-access";
import { meetingPeople } from "@/lib/server/meetings/workspace-people";
import type { WorkspacePermissions } from "@/lib/workspace/protocol";

const UNFINISHED = ["proposed", "assigned", "accepted", "blocked"];

/**
 * GET — what this meeting is about and what is still open from earlier ones.
 *
 * Belonging to today's meeting says nothing about the previous ones: each
 * earlier occurrence is shown only to people who had access to it.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const viewer = await resolveWorkspaceViewer();
    const permissions = await resolveWorkspaceAccess(id, viewer);
    const [record, people] = await Promise.all([
      prisma.meetingRecord.findUniqueOrThrow({ where: { id }, include: { user: { select: { name: true } }, series: { select: { title: true } } } }),
      meetingPeople(id),
    ]);

    const earlier =
      record.seriesId && !permissions.isGuest
        ? await prisma.meetingRecord.findMany({
            where: {
              seriesId: record.seriesId,
              organizationId: record.organizationId,
              id: { not: id },
              ...(record.scheduledStartUtc ? { scheduledStartUtc: { lt: record.scheduledStartUtc } } : { createdAt: { lt: record.createdAt } }),
            },
            orderBy: { scheduledStartUtc: "desc" },
            take: 5,
            select: { id: true },
          })
        : [];
    const access = await Promise.all(
      earlier.map((item) =>
        resolveWorkspaceAccess(item.id, viewer).then(
          (granted): [string, WorkspacePermissions] => [item.id, granted],
          (error: unknown) => {
            if (error instanceof WorkspaceAccessError) return null;
            throw error;
          },
        ),
      ),
    );
    const allowed = access.filter((item) => item !== null).map(([itemId]) => itemId);
    const previous = allowed.length
      ? await prisma.meetingRecord.findMany({
          where: { id: { in: allowed } },
          orderBy: { scheduledStartUtc: "desc" },
          include: {
            outcome: { select: { summary: true } },
            decisions: { where: { status: { in: ["approved", "deferred"] } }, select: { id: true, title: true, status: true } },
            actions: { where: { status: { in: UNFINISHED } }, orderBy: { dueAt: "asc" } },
            questions: { where: { status: "open" }, select: { id: true, text: true }, take: 10 },
            parkingItems: { where: { status: "parked" }, select: { id: true, text: true }, take: 10 },
          },
        })
      : [];
    const last = previous[0];

    return NextResponse.json({
      ok: true,
      passport: {
        meeting: {
          id: record.id,
          title: record.title,
          purpose: record.purpose,
          status: record.status,
          organizerName: record.user.name,
          scheduledStartUtc: record.scheduledStartUtc?.toISOString() ?? null,
          seriesId: record.seriesId,
          seriesTitle: record.series?.title ?? null,
          occurrenceIndex: record.occurrenceIndex,
        },
        participants: people
          .filter((person) => !permissions.isGuest || person.role !== "invited")
          .map((person) => ({ id: person.actorId, name: person.name, role: person.role, isGuest: person.role === "guest" })),
        previousOccurrences: previous.map((item) => ({
          id: item.id,
          title: item.title,
          occurredAt: (item.scheduledStartUtc ?? item.createdAt).toISOString(),
          status: item.status,
          summary: item.outcome?.summary ?? "",
          decisions: item.decisions,
          openActions: item.actions.length,
        })),
        openCommitments: previous
          .flatMap((item) =>
            item.actions.map((action) => ({
              id: action.id,
              title: action.title,
              ownerName: action.ownerName,
              dueAt: action.dueAt?.toISOString() ?? null,
              status: action.status,
              fromMeetingTitle: item.title,
            })),
          )
          .slice(0, 30),
        unresolvedQuestions: last?.questions ?? [],
        carriedParking: last?.parkingItems ?? [],
      },
    });
  } catch (error) {
    return workspaceErrorResponse(error);
  }
}
