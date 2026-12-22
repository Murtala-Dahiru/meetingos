/**
 * Workspace access — the server-side authorization boundary for every
 * Phase 5 capability (agenda, notes, documents, canvas, decisions, actions,
 * polls, questions, parking lot, facilitation, outcomes).
 *
 * The viewer's capabilities are computed HERE from database state (meeting
 * ownership, participant rows, invitations, facilitator designation, guest
 * identity) — never from anything the browser claims. UI hiding is never the
 * enforcement layer; every op re-resolves access server-side.
 */

import { cookies } from "next/headers";
import { meetingAuthority } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";
import { getSessionUser, type SessionUser } from "@/lib/server/session";
import { GUEST_COOKIE } from "@/lib/server/meetings/authorization";
import type { WorkspacePermissions, WorkspaceRole } from "@/lib/workspace/protocol";

export class WorkspaceAccessError extends Error {
  constructor(
    public code:
      | "not-found"
      | "forbidden"
      | "guest-pending",
    message: string,
  ) {
    super(message);
  }
}

export interface WorkspaceViewer {
  userId: string | null;
  guestKey: string | null;
  name: string;
  email: string | null;
  sessionUser: SessionUser | null;
}

/** Reads the guest identity cookie (without creating one). */
async function readGuestIdentity(): Promise<{ guestKey: string; name: string } | null> {
  const store = await cookies();
  const raw = store.get(GUEST_COOKIE)?.value;
  if (!raw) return null;
  const idx = raw.indexOf(".");
  if (idx <= 0) return null;
  const guestKey = raw.slice(0, idx);
  try {
    return { guestKey, name: decodeURIComponent(raw.slice(idx + 1)) || "Guest" };
  } catch {
    return { guestKey, name: "Guest" };
  }
}

/** Resolves the current viewer (session user first, then guest identity). */
export async function resolveWorkspaceViewer(): Promise<WorkspaceViewer> {
  const user = await getSessionUser();
  if (user) {
    return {
      userId: user.id,
      guestKey: null,
      name: user.name,
      email: user.email,
      sessionUser: user,
    };
  }
  const guest = await readGuestIdentity();
  if (guest) {
    return { userId: null, guestKey: guest.guestKey, name: guest.name, email: null, sessionUser: null };
  }
  return { userId: null, guestKey: null, name: "Anonymous", email: null, sessionUser: null };
}

/**
 * Computes the viewer's capabilities for a meeting workspace.
 *
 * Access ladder (server-side, in order):
 *  1. Organizer (record owner) — everything.
 *  2. Admitted member participant — role-based (host/cohost/participant).
 *  3. Invited member (accepted or pending invitation for their email) —
 *     participant capabilities so invitees can prepare before joining.
 *  4. Admitted guest participant — scoped guest capabilities.
 *  5. Guest without an admitted participant row — nothing yet (they must go
 *     through the join/waiting-room flow first).
 *
 * The designated facilitator gains facilitation powers (agenda flow, timers,
 * stage, focus) on top of their base role.
 */
export async function resolveWorkspaceAccess(
  meetingRecordId: string,
  viewer: WorkspaceViewer,
): Promise<WorkspacePermissions> {
  const record = await prisma.meetingRecord.findUnique({
    where: { id: meetingRecordId },
    select: { id: true, userId: true, organizationId: true, room: { select: { id: true } } },
  });
  if (!record) throw new WorkspaceAccessError("not-found", "Meeting not found.");

  // Organization authority: the organizer (while still a member of the
  // meeting's org) gets organizer access; org owners/admins get host access.
  const authority = await meetingAuthority(viewer.userId, record);
  if (authority === "organizer") return organizerAccess(viewer);
  if (authority === "org-admin") return buildAccess("host", viewer, record);

  if (!record.room) {
    // No media room yet → only the organizer may prepare.
    throw new WorkspaceAccessError("forbidden", "This meeting is not open yet.");
  }

  const participant = await prisma.meetingParticipant.findFirst({
    where: {
      meetingRoomId: record.room.id,
      OR: [
        { userId: viewer.userId ?? "" },
        { guestKey: viewer.guestKey ?? "" },
      ],
    },
  });

  if (participant) {
    if (participant.removedAt) {
      throw new WorkspaceAccessError("forbidden", "You were removed from this meeting.");
    }
    const isGuestParticipant = participant.userId === null;
    return buildAccess(
      isGuestParticipant ? "guest" : (participant.role as WorkspaceRole),
      viewer,
      record,
    );
  }

  // Invited member (pre-join preparation access).
  if (viewer.email) {
    const invitation = await prisma.meetingInvitation.findFirst({
      where: { meetingRecordId, email: viewer.email, status: { in: ["pending", "accepted"] } },
    });
    if (invitation) return buildAccess("participant", viewer, record);
  }

  throw new WorkspaceAccessError("forbidden", "You don't have access to this meeting workspace.");
}

function organizerAccess(viewer: WorkspaceViewer): WorkspacePermissions {
  return {
    role: "organizer",
    isOrganizer: true,
    isHost: true,
    isFacilitator: true,
    isGuest: false,
    actorId: viewer.userId ?? "",
    actorName: viewer.name,
    canEditAgenda: true,
    canEditNotes: true,
    canEditCanvas: true,
    canAddDocuments: true,
    canManageDocumentAccess: true,
    canProposeDecisions: true,
    canApproveDecisions: true,
    canCreateActions: true,
    canManageActions: true,
    canCreatePolls: true,
    canVote: true,
    canAskQuestions: true,
    canUseParking: true,
    canSeeInternal: true,
  };
}

async function buildAccess(
  baseRole: WorkspaceRole,
  viewer: WorkspaceViewer,
  record: { id: string; userId: string },
): Promise<WorkspacePermissions> {
  const isGuest = baseRole === "guest";
  const isHostRole = baseRole === "host" || baseRole === "cohost";

  // Designated facilitator (members only — the host can hand the role over).
  let isFacilitator = false;
  if (viewer.userId) {
    const workspace = await prisma.meetingWorkspace.findUnique({
      where: { meetingRecordId: record.id },
      select: { facilitatorUserId: true },
    });
    isFacilitator = workspace?.facilitatorUserId === viewer.userId;
  }

  const actorId = isGuest
    ? `guest:${viewer.guestKey ?? "unknown"}`
    : (viewer.userId ?? "");

  return {
    role: isFacilitator && !isHostRole ? "facilitator" : baseRole,
    isOrganizer: false,
    isHost: isHostRole,
    isFacilitator: isFacilitator || isHostRole,
    isGuest,
    actorId,
    actorName: viewer.name,
    canEditAgenda: true,
    canEditNotes: true,
    // Guests collaborate on the shared canvas and shared notes (spec: guest
    // experience); what they cannot touch is private notes, host-level
    // documents, internal decisions/actions and previous occurrences.
    canEditCanvas: true,
    canAddDocuments: true,
    canManageDocumentAccess: isHostRole,
    canProposeDecisions: true,
    // Formal approvals are a host/facilitator responsibility — proposers
    // without host rights cannot single-handedly confirm a decision.
    canApproveDecisions: isHostRole || isFacilitator,
    canCreateActions: true,
    canManageActions: !isGuest,
    canCreatePolls: isHostRole || isFacilitator,
    canVote: true,
    canAskQuestions: true,
    canUseParking: true,
    canSeeInternal: !isGuest,
  };
}
