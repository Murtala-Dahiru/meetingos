import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";
import {
  can,
  canAssignRole,
  canManageMember,
  getMembership,
  isOrgRole,
  type OrgAction,
  type OrgMembership,
  type OrgRole,
} from "@/lib/server/tenant";

/**
 * Organization administration. Every function takes the acting user's id and
 * re-checks membership and role in the database — organization ids from the
 * browser are only ever lookup keys, never proof of access.
 *
 * Membership mutations run in a transaction holding a per-organization
 * advisory lock, so concurrent role changes cannot leave an org without an
 * owner.
 */

export type OrgResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: "not-found" | "forbidden" | "invalid" | "conflict" | "expired"; message: string };


const INVITE_TTL_DAYS = 7;
const NAME_MAX = 80;

type OrgErrorCode = "not-found" | "forbidden" | "invalid" | "conflict" | "expired";

function fail<T = undefined>(code: OrgErrorCode, message: string): OrgResult<T> {
  return { ok: false, code, message };
}

export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/** Loads the actor's membership and checks a permission. Non-members get not-found (no existence leak). */
async function authorize(
  actorId: string,
  organizationId: string,
  action: OrgAction,
): Promise<OrgResult<OrgMembership>> {
  const membership = await getMembership(actorId, organizationId);
  if (!membership) return fail("not-found", "Organization not found.");
  if (!can(membership.role, action)) {
    await writeAudit({ userId: actorId, organizationId, action: `org.${action}`, outcome: "denied" });
    return fail("forbidden", "You don't have permission to do that in this organization.");
  }
  return { ok: true, data: membership };
}

async function lockOrg(tx: Prisma.TransactionClient, organizationId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"org:" + organizationId}))`;
}

function cleanName(name: string): string | null {
  const value = name.trim().replace(/\s+/g, " ");
  return value.length >= 2 && value.length <= NAME_MAX ? value : null;
}

// --- Organizations ------------------------------------------------------------------

export async function createOrganization(actorId: string, name: string): Promise<OrgResult<{ id: string; name: string }>> {
  const clean = cleanName(name);
  if (!clean) return fail("invalid", `Use 2–${NAME_MAX} characters for the organization name.`);
  const org = await prisma.organization.create({
    data: {
      name: clean,
      personal: false,
      createdById: actorId,
      memberships: { create: { userId: actorId, role: "owner" } },
    },
    select: { id: true, name: true },
  });
  await writeAudit({ userId: actorId, organizationId: org.id, action: "org.create", targetType: "organization", targetId: org.id });
  return { ok: true, data: org };
}

export async function renameOrganization(actorId: string, organizationId: string, name: string): Promise<OrgResult<{ name: string }>> {
  const auth = await authorize(actorId, organizationId, "org.rename");
  if (!auth.ok) return auth;
  const clean = cleanName(name);
  if (!clean) return fail("invalid", `Use 2–${NAME_MAX} characters for the organization name.`);
  await prisma.organization.update({ where: { id: organizationId }, data: { name: clean } });
  await writeAudit({ userId: actorId, organizationId, action: "org.rename", targetType: "organization", targetId: organizationId });
  return { ok: true, data: { name: clean } };
}

/** Permanently deletes an organization and everything it owns. Owner only; requires the exact name. */
export async function deleteOrganization(actorId: string, organizationId: string, confirmName: string): Promise<OrgResult> {
  const auth = await authorize(actorId, organizationId, "org.delete");
  if (!auth.ok) return auth;
  if (auth.data.personal) return fail("invalid", "Your personal workspace can't be deleted.");
  if (confirmName.trim() !== auth.data.name) return fail("invalid", "Type the organization's exact name to confirm.");
  // Audit first (the org row and its audit link go with the delete; the event keeps the id in metadata).
  await writeAudit({ userId: actorId, action: "org.delete", targetType: "organization", targetId: organizationId, metadata: { organizationId } });
  await prisma.organization.delete({ where: { id: organizationId } });
  return { ok: true, data: undefined };
}

// --- Members ------------------------------------------------------------------------

export interface MemberView {
  userId: string;
  name: string;
  email: string;
  role: OrgRole;
  joinedAt: string;
}

export async function listMembers(actorId: string, organizationId: string): Promise<OrgResult<MemberView[]>> {
  const auth = await authorize(actorId, organizationId, "members.view");
  if (!auth.ok) return auth;
  const rows = await prisma.membership.findMany({
    where: { organizationId },
    select: { role: true, createdAt: true, user: { select: { id: true, name: true, email: true } } },
    orderBy: { createdAt: "asc" },
  });
  return {
    ok: true,
    data: rows.map((r) => ({
      userId: r.user.id,
      name: r.user.name,
      email: r.user.email,
      role: isOrgRole(r.role) ? r.role : "member",
      joinedAt: r.createdAt.toISOString(),
    })),
  };
}

export async function changeMemberRole(
  actorId: string,
  organizationId: string,
  targetUserId: string,
  role: OrgRole,
): Promise<OrgResult<{ role: OrgRole }>> {
  if (!isOrgRole(role)) return fail("invalid", "Unknown role.");
  const result = await prisma.$transaction(async (tx) => {
    await lockOrg(tx, organizationId);
    const actor = await tx.membership.findUnique({ where: { userId_organizationId: { userId: actorId, organizationId } } });
    if (!actor) return fail<{ role: OrgRole }>("not-found", "Organization not found.");
    const actorRole = isOrgRole(actor.role) ? actor.role : "member";
    if (targetUserId === actorId && actorRole !== "owner") {
      return fail<{ role: OrgRole }>("forbidden", "You can't change your own role.");
    }
    const target = await tx.membership.findUnique({ where: { userId_organizationId: { userId: targetUserId, organizationId } } });
    if (!target) return fail<{ role: OrgRole }>("not-found", "That person isn't a member of this organization.");
    const targetRole = isOrgRole(target.role) ? target.role : "member";
    if (!canManageMember(actorRole, targetRole, "role") || !canAssignRole(actorRole, role)) {
      return fail<{ role: OrgRole }>("forbidden", "You don't have permission to make that change.");
    }
    if (targetRole === "owner" && role !== "owner") {
      const owners = await tx.membership.count({ where: { organizationId, role: "owner" } });
      if (owners <= 1) return fail<{ role: OrgRole }>("conflict", "An organization needs at least one owner. Make someone else an owner first.");
    }
    await tx.membership.update({ where: { id: target.id }, data: { role } });
    return { ok: true as const, data: { role } };
  });
  await writeAudit({
    userId: actorId,
    organizationId,
    action: "org.member.role",
    targetType: "user",
    targetId: targetUserId,
    outcome: result.ok ? "success" : "denied",
    metadata: result.ok ? { role } : { code: result.code },
  });
  return result;
}

/**
 * Removes a member (or the actor leaves when targetUserId === actorId).
 * In the same transaction the member loses participant seats and pending
 * meeting invitations in this organization's meetings.
 */
export async function removeMember(actorId: string, organizationId: string, targetUserId: string): Promise<OrgResult> {
  const leaving = actorId === targetUserId;
  const result = await prisma.$transaction(async (tx) => {
    await lockOrg(tx, organizationId);
    const org = await tx.organization.findUnique({ where: { id: organizationId }, select: { personal: true } });
    const actor = await tx.membership.findUnique({ where: { userId_organizationId: { userId: actorId, organizationId } } });
    if (!org || !actor) return fail("not-found", "Organization not found.");
    if (org.personal) return fail("invalid", "You can't leave or remove members from a personal workspace.");
    const target = leaving
      ? actor
      : await tx.membership.findUnique({ where: { userId_organizationId: { userId: targetUserId, organizationId } } });
    if (!target) return fail("not-found", "That person isn't a member of this organization.");
    const actorRole = isOrgRole(actor.role) ? actor.role : "member";
    const targetRole = isOrgRole(target.role) ? target.role : "member";
    if (!leaving && !canManageMember(actorRole, targetRole, "remove")) {
      return fail("forbidden", "You don't have permission to remove this member.");
    }
    if (targetRole === "owner") {
      const owners = await tx.membership.count({ where: { organizationId, role: "owner" } });
      if (owners <= 1) {
        return fail("conflict", leaving
          ? "You're the only owner. Make someone else an owner before leaving, or delete the organization."
          : "An organization needs at least one owner.");
      }
    }

    await tx.membership.delete({ where: { id: target.id } });

    // Revoke meeting access that came from being part of this organization.
    const now = new Date();
    await tx.meetingParticipant.updateMany({
      where: { userId: targetUserId, removedAt: null, meetingRoom: { meetingRecord: { organizationId } } },
      data: { removedAt: now },
    });
    const removedUser = await tx.user.findUnique({ where: { id: targetUserId }, select: { email: true } });
    if (removedUser) {
      await tx.meetingInvitation.updateMany({
        where: { email: removedUser.email, status: { in: ["pending", "accepted"] }, meetingRecord: { organizationId } },
        data: { status: "revoked" },
      });
    }
    return { ok: true as const, data: undefined };
  });
  await writeAudit({
    userId: actorId,
    organizationId,
    action: leaving ? "org.member.leave" : "org.member.remove",
    targetType: "user",
    targetId: targetUserId,
    outcome: result.ok ? "success" : "denied",
    metadata: result.ok ? undefined : { code: result.code },
  });
  return result;
}

// --- Invitations -----------------------------------------------------------------------

export interface InvitationView {
  id: string;
  email: string;
  role: OrgRole;
  status: "pending" | "accepted" | "revoked" | "expired";
  createdAt: string;
  expiresAt: string;
}

function invitationStatus(i: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }): InvitationView["status"] {
  if (i.acceptedAt) return "accepted";
  if (i.revokedAt) return "revoked";
  if (i.expiresAt.getTime() <= Date.now()) return "expired";
  return "pending";
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function createInvitation(
  actorId: string,
  organizationId: string,
  emailInput: string,
  role: OrgRole,
): Promise<OrgResult<{ invitation: InvitationView; token: string }>> {
  const auth = await authorize(actorId, organizationId, "invitations.manage");
  if (!auth.ok) return auth;
  if (auth.data.personal) return fail("invalid", "Create an organization to invite people — personal workspaces are just for you.");
  if (!isOrgRole(role) || !canAssignRole(auth.data.role, role)) return fail("forbidden", "You can't invite someone with that role.");
  const email = emailInput.trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 320) return fail("invalid", "Enter a valid email address.");

  const token = randomBytes(32).toString("base64url");
  const result = await prisma.$transaction(async (tx) => {
    await lockOrg(tx, organizationId);
    const alreadyMember = await tx.membership.findFirst({ where: { organizationId, user: { email } }, select: { id: true } });
    if (alreadyMember) return fail<{ invitation: InvitationView; token: string }>("conflict", "That person is already a member.");
    // One live invitation per address: a new invite replaces the previous one.
    await tx.organizationInvitation.updateMany({
      where: { organizationId, email, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const row = await tx.organizationInvitation.create({
      data: {
        organizationId,
        email,
        role,
        tokenHash: hashInviteToken(token),
        invitedById: actorId,
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 24 * 60 * 60 * 1000),
      },
    });
    return {
      ok: true as const,
      data: {
        token,
        invitation: {
          id: row.id,
          email: row.email,
          role,
          status: "pending" as const,
          createdAt: row.createdAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
        },
      },
    };
  });
  if (result.ok) {
    await writeAudit({ userId: actorId, organizationId, action: "org.invitation.create", targetType: "invitation", targetId: result.data.invitation.id, metadata: { role } });
  }
  return result;
}

export async function listInvitations(actorId: string, organizationId: string): Promise<OrgResult<InvitationView[]>> {
  const auth = await authorize(actorId, organizationId, "invitations.manage");
  if (!auth.ok) return auth;
  const rows = await prisma.organizationInvitation.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
  return {
    ok: true,
    data: rows.map((r) => ({
      id: r.id,
      email: r.email,
      role: isOrgRole(r.role) ? r.role : "member",
      status: invitationStatus(r),
      createdAt: r.createdAt.toISOString(),
      expiresAt: r.expiresAt.toISOString(),
    })),
  };
}

export async function revokeInvitation(actorId: string, organizationId: string, invitationId: string): Promise<OrgResult> {
  const auth = await authorize(actorId, organizationId, "invitations.manage");
  if (!auth.ok) return auth;
  // Scoped by organization: an id from another org simply matches nothing.
  const updated = await prisma.organizationInvitation.updateMany({
    where: { id: invitationId, organizationId, acceptedAt: null, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (updated.count === 0) return fail("not-found", "No pending invitation with that id.");
  await writeAudit({ userId: actorId, organizationId, action: "org.invitation.revoke", targetType: "invitation", targetId: invitationId });
  return { ok: true, data: undefined };
}

/** Public preview for the accept page: organization name and invited email only. */
export async function previewInvitation(token: string): Promise<OrgResult<{ organizationName: string; email: string; role: OrgRole }>> {
  const row = await prisma.organizationInvitation.findUnique({
    where: { tokenHash: hashInviteToken(token) },
    include: { organization: { select: { name: true } } },
  });
  if (!row) return fail("not-found", "This invitation link isn't valid.");
  const status = invitationStatus(row);
  if (status !== "pending") return fail("expired", status === "accepted" ? "This invitation was already used." : "This invitation has expired or was withdrawn.");
  return { ok: true, data: { organizationName: row.organization.name, email: row.email, role: isOrgRole(row.role) ? row.role : "member" } };
}

/** Accepts an invitation for the signed-in user. Single use, email-bound, expiring. */
export async function acceptInvitation(
  user: { id: string; email: string; emailVerifiedAt: Date | null },
  token: string,
): Promise<OrgResult<{ organizationId: string }>> {
  const tokenHash = hashInviteToken(token);
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.organizationInvitation.findUnique({ where: { tokenHash } });
    if (!row) return fail<{ organizationId: string }>("not-found", "This invitation link isn't valid.");
    await lockOrg(tx, row.organizationId);
    if (row.email !== user.email.toLowerCase()) {
      return fail<{ organizationId: string }>("forbidden", "This invitation was sent to a different email address. Sign in with that address to accept it.");
    }
    if (!user.emailVerifiedAt) return fail<{ organizationId: string }>("forbidden", "Confirm your email address first.");
    // Atomic single use: only one transaction can flip a live invitation.
    const claimed = await tx.organizationInvitation.updateMany({
      where: { id: row.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { acceptedAt: new Date(), acceptedById: user.id },
    });
    if (claimed.count === 0) {
      return fail<{ organizationId: string }>("expired", row.acceptedAt ? "This invitation was already used." : "This invitation has expired or was withdrawn.");
    }
    const existing = await tx.membership.findUnique({
      where: { userId_organizationId: { userId: user.id, organizationId: row.organizationId } },
    });
    if (!existing) {
      await tx.membership.create({ data: { userId: user.id, organizationId: row.organizationId, role: row.role } });
    }
    return { ok: true as const, data: { organizationId: row.organizationId } };
  });
  await writeAudit({
    userId: user.id,
    organizationId: result.ok ? result.data.organizationId : null,
    action: "org.invitation.accept",
    outcome: result.ok ? "success" : "denied",
    metadata: result.ok ? undefined : { code: result.code },
  });
  return result;
}

// --- Audit ------------------------------------------------------------------------------

export interface AuditView {
  id: string;
  action: string;
  outcome: string;
  actorName: string | null;
  targetType: string | null;
  targetId: string | null;
  createdAt: string;
}

export async function listOrgAudit(actorId: string, organizationId: string): Promise<OrgResult<AuditView[]>> {
  const auth = await authorize(actorId, organizationId, "audit.view");
  if (!auth.ok) return auth;
  const rows = await prisma.auditEvent.findMany({
    where: { organizationId },
    orderBy: { createdAt: "desc" },
    take: 200,
    select: { id: true, action: true, outcome: true, targetType: true, targetId: true, createdAt: true, user: { select: { name: true } } },
  });
  return {
    ok: true,
    data: rows.map((r) => ({
      id: r.id,
      action: r.action,
      outcome: r.outcome,
      actorName: r.user?.name ?? null,
      targetType: r.targetType,
      targetId: r.targetId,
      createdAt: r.createdAt.toISOString(),
    })),
  };
}
