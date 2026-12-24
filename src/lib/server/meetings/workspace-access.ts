import { prisma } from "@/lib/server/db";
import { isHostRole, isInvited, resolveRequester, type Requester } from "@/lib/server/meetings/authorization";
import { entryOf } from "@/lib/server/meetings/guest-access";
import { meetingAuthority } from "@/lib/server/tenant";
import type { WorkspacePermissions, WorkspaceRole } from "@/lib/workspace/protocol";

/**
 * Who may do what in a meeting's workspace, decided from the database on
 * every request and re-checked while a stream is open.
 *
 *   organizer, org admin   everything
 *   member who took part   by role, also after the meeting
 *   invited member         as a participant, so they can prepare
 *   guest                  only while they are in the running meeting
 *
 * A personal room is one lasting workspace used with different people, so
 * members other than its owner are treated like guests in time: they see it
 * while they are in it.
 */

export class WorkspaceAccessError extends Error {
  constructor(
    public code: "not-found" | "forbidden",
    message: string,
  ) {
    super(message);
  }
}

export type WorkspaceViewer = Requester;
export const resolveWorkspaceViewer = resolveRequester;
export const guestActorId = (participantId: string) => `guest:${participantId}`;

export async function resolveWorkspaceAccess(meetingRecordId: string, viewer: WorkspaceViewer): Promise<WorkspacePermissions> {
  // Reads side by side: nested ones would run one after the other, on every request.
  const [record, workspace, seat, entry] = await Promise.all([
    prisma.meetingRecord.findUnique({ where: { id: meetingRecordId }, select: { id: true, userId: true, organizationId: true, origin: true } }),
    viewer.userId ? prisma.meetingWorkspace.findUnique({ where: { meetingRecordId }, select: { facilitatorUserId: true } }) : null,
    prisma.meetingParticipant.findFirst({
      where: { meetingRoom: { meetingRecordId }, ...(viewer.userId ? { userId: viewer.userId } : { guestKey: viewer.guestKey ?? "-" }) },
      select: { id: true, name: true, role: true, joinedAt: true, leftAt: true, removedAt: true, meetingRoom: { select: { status: true } } },
    }),
    viewer.userId ? null : entryOf(meetingRecordId, viewer),
  ]);
  if (!record) throw new WorkspaceAccessError("not-found", "Meeting not found.");

  const facilitates = viewer.userId !== null && workspace?.facilitatorUserId === viewer.userId;
  const authority = await meetingAuthority(viewer.userId, record);
  if (authority) {
    return permissionsFor(authority === "organizer" ? "organizer" : "host", viewer.userId!, viewer.name, facilitates);
  }

  if (seat?.removedAt) throw new WorkspaceAccessError("forbidden", "You were removed from this meeting.");
  const inRoom = Boolean(seat?.joinedAt && !seat.leftAt && seat.meetingRoom.status === "active");
  if (!viewer.userId) {
    if (seat && inRoom && entry?.open) return permissionsFor("guest", guestActorId(seat.id), seat.name, false);
    throw new WorkspaceAccessError("forbidden", "Guests can use the workspace while they are in the meeting.");
  }
  if (seat?.joinedAt && (inRoom || record.origin !== "personal")) {
    return permissionsFor(seat.role === "cohost" ? "cohost" : "participant", viewer.userId, viewer.name, facilitates);
  }
  if (record.origin !== "personal" && (await isInvited(record.id, viewer.user?.email))) {
    return permissionsFor("participant", viewer.userId, viewer.name, facilitates);
  }
  throw new WorkspaceAccessError("forbidden", "You don't have access to this meeting workspace.");
}

export function permissionsFor(base: WorkspaceRole, actorId: string, actorName: string, facilitates: boolean): WorkspacePermissions {
  const isOrganizer = base === "organizer";
  const isHost = isOrganizer || isHostRole(base);
  const isGuest = base === "guest";
  const isFacilitator = isHost || (facilitates && !isGuest);
  return {
    role: isFacilitator && !isHost ? "facilitator" : base,
    isOrganizer,
    isHost,
    isFacilitator,
    isGuest,
    actorId,
    actorName,
    canEditAgenda: !isGuest,
    canEditNotes: true,
    canEditCanvas: true,
    canUseTemplates: !isGuest,
    canAddDocuments: true,
    canManageDocumentAccess: isHost,
    canProposeDecisions: true,
    // Whoever proposes a decision can't confirm it alone.
    canApproveDecisions: isFacilitator,
    canCreateActions: true,
    canManageActions: isFacilitator,
    canCreatePolls: isFacilitator,
    canVote: true,
    canAskQuestions: true,
    canUseParking: true,
    canSeeInternal: !isGuest,
  };
}

/** The response for a request that has no access; anything else is a bug. */
export function workspaceErrorResponse(error: unknown): Response {
  if (error instanceof WorkspaceAccessError) {
    return Response.json({ ok: false, code: error.code, message: error.message }, { status: error.code === "not-found" ? 404 : 403 });
  }
  console.error("[workspace]", error);
  return Response.json({ ok: false, code: "server-error", message: "Something went wrong. Try again." }, { status: 500 });
}
