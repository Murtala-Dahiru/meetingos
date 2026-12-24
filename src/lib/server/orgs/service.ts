import { createHash, randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { writeAudit } from "@/lib/server/audit";
import { filesOf, removeFiles } from "@/lib/server/stored-files";
import { afterRemoval } from "@/lib/server/communicate/conversations";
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
  const files = await filesOf({ organizationIds: [organizationId] });
  await prisma.organization.delete({ where: { id: organizationId } });
  await removeFiles(files);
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

/** What somebody had in an organization, to give back after a suspension. */
interface Kept {
  teams: { teamId: string; isLead: boolean }[];
  chats: Prisma.ChatMemberCreateManyInput[];
  shares: string[];
  seats: string[];
  invitations: { id: string; status: string }[];
}

/** Ends a membership with everything that came from it, and says what that was. */
async function endMembership(tx: Prisma.TransactionClient, organizationId: string, userId: string, membershipId: string): Promise<{ conversationIds: string[]; kept: Kept }> {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { email: true } });
  const [chats, teams, shares, seats, invitations] = [
    await tx.chatMember.findMany({ where: { userId, conversation: { organizationId } } }),
    await tx.organizationTeamMember.findMany({ where: { userId, team: { organizationId } }, select: { teamId: true, isLead: true } }),
    await tx.contactShare.findMany({ where: { organizationId, sharedById: userId }, select: { contactId: true } }),
    await tx.meetingParticipant.findMany({ where: { userId, removedAt: null, meetingRoom: { meetingRecord: { organizationId } } }, select: { id: true } }),
    user ? await tx.meetingInvitation.findMany({ where: { email: user.email, status: { in: ["pending", "accepted"] }, meetingRecord: { organizationId } }, select: { id: true, status: true } }) : [],
  ];
  // Their conversations in Communicate, teams and shares end with the
  // membership, whether or not the database's own guards are installed.
  await tx.chatMember.deleteMany({ where: { userId, conversation: { organizationId } } });
  await tx.organizationTeamMember.deleteMany({ where: { userId, team: { organizationId } } });
  await tx.contactShare.deleteMany({ where: { organizationId, sharedById: userId } });
  await tx.membership.delete({ where: { id: membershipId } });
  // Meeting access that came from being part of this organization.
  await tx.meetingParticipant.updateMany({ where: { id: { in: seats.map((seat) => seat.id) } }, data: { removedAt: new Date() } });
  await tx.meetingInvitation.updateMany({ where: { id: { in: invitations.map((row) => row.id) } }, data: { status: "revoked" } });
  return {
    conversationIds: chats.map((chat) => chat.conversationId),
    kept: { teams, chats, shares: shares.map((share) => share.contactId), seats: seats.map((seat) => seat.id), invitations },
  };
}

/**
 * Removes a member (or the actor leaves when targetUserId === actorId).
 * In the same transaction the member loses participant seats and pending
 * meeting invitations in this organization's meetings.
 */
export async function removeMember(actorId: string, organizationId: string, targetUserId: string): Promise<OrgResult> {
  const leaving = actorId === targetUserId;
  let conversationIds: string[] = [];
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

    conversationIds = (await endMembership(tx, organizationId, targetUserId, target.id)).conversationIds;
    return { ok: true as const, data: undefined };
  });
  // Running calls and notifications can't wait for the next visit either.
  if (result.ok) await afterRemoval(targetUserId, conversationIds).catch((error) => console.error("[orgs] communicate clean-up", error));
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

// --- Suspension ----------------------------------------------------------------------------

/**
 * Puts a membership on hold. The membership itself ends, so nothing in the app
 * or the database can forget to refuse them; a row of its own remembers the
 * role, teams and conversations for the day they come back.
 */
export async function suspendMember(actorId: string, organizationId: string, targetUserId: string): Promise<OrgResult> {
  let conversationIds: string[] = [];
  const result = await prisma.$transaction(async (tx) => {
    await lockOrg(tx, organizationId);
    const [org, actor, target] = [
      await tx.organization.findUnique({ where: { id: organizationId }, select: { personal: true } }),
      await tx.membership.findUnique({ where: { userId_organizationId: { userId: actorId, organizationId } } }),
      await tx.membership.findUnique({ where: { userId_organizationId: { userId: targetUserId, organizationId } } }),
    ];
    if (!org || !actor || org.personal) return fail("not-found", "Organization not found.");
    if (!target) return fail("not-found", "That person isn't a member of this organization.");
    if (actorId === targetUserId) return fail("invalid", "You can't suspend yourself.");
    const actorRole = isOrgRole(actor.role) ? actor.role : "member";
    const targetRole = isOrgRole(target.role) ? target.role : "member";
    if (!canManageMember(actorRole, targetRole, "remove")) return fail("forbidden", "You don't have permission to suspend this member.");
    if (targetRole === "owner" && (await tx.membership.count({ where: { organizationId, role: "owner" } })) <= 1) return fail("conflict", "An organization needs at least one owner.");
    const ended = await endMembership(tx, organizationId, targetUserId, target.id);
    conversationIds = ended.conversationIds;
    await tx.suspendedMember.create({ data: { organizationId, userId: targetUserId, role: targetRole, title: target.title, suspendedById: actorId, restoreJson: JSON.stringify(ended.kept) } });
    return { ok: true as const, data: undefined };
  }, { timeout: 30_000, maxWait: 10_000 });
  if (result.ok) await afterRemoval(targetUserId, conversationIds).catch((error) => console.error("[orgs] communicate clean-up", error));
  await writeAudit({ userId: actorId, organizationId, action: "org.member.suspend", targetType: "user", targetId: targetUserId, outcome: result.ok ? "success" : "denied", metadata: result.ok ? undefined : { code: result.code } });
  return result;
}

/** Gives a suspended person back what still exists of what they had. */
export async function reactivateMember(actorId: string, organizationId: string, targetUserId: string): Promise<OrgResult> {
  const result = await prisma.$transaction(async (tx) => {
    await lockOrg(tx, organizationId);
    const actor = await tx.membership.findUnique({ where: { userId_organizationId: { userId: actorId, organizationId } } });
    if (!actor) return fail("not-found", "Organization not found.");
    const held = await tx.suspendedMember.findUnique({ where: { organizationId_userId: { organizationId, userId: targetUserId } } });
    const actorRole = isOrgRole(actor.role) ? actor.role : "member";
    const role = held && isOrgRole(held.role) ? held.role : "member";
    if (!can(actorRole, "invitations.manage") || !canManageMember(actorRole, role, "remove")) return fail("forbidden", "You don't have permission to reactivate this member.");
    if (!held) return fail("not-found", "That person isn't suspended.");
    const kept = JSON.parse(held.restoreJson) as Partial<Kept>;
    // The database refuses a membership while the suspension exists.
    await tx.suspendedMember.delete({ where: { id: held.id } });
    await tx.membership.create({ data: { organizationId, userId: targetUserId, role, title: held.title } });
    const teams = await tx.organizationTeam.findMany({ where: { organizationId, id: { in: (kept.teams ?? []).map((team) => team.teamId) } }, select: { id: true } });
    await tx.organizationTeamMember.createMany({ skipDuplicates: true, data: (kept.teams ?? []).filter((team) => teams.some((row) => row.id === team.teamId)).map((team) => ({ ...team, userId: targetUserId })) });
    const chats = await tx.chatConversation.findMany({ where: { organizationId, id: { in: (kept.chats ?? []).map((chat) => chat.conversationId) } }, select: { id: true } });
    await tx.chatMember.createMany({ skipDuplicates: true, data: (kept.chats ?? []).filter((chat) => chats.some((row) => row.id === chat.conversationId)) });
    const contacts = await tx.contact.findMany({ where: { userId: targetUserId, id: { in: kept.shares ?? [] } }, select: { id: true } });
    await tx.contactShare.createMany({ skipDuplicates: true, data: contacts.map((contact) => ({ contactId: contact.id, organizationId, sharedById: targetUserId })) });
    await tx.meetingParticipant.updateMany({ where: { userId: targetUserId, id: { in: kept.seats ?? [] } }, data: { removedAt: null } });
    for (const status of ["pending", "accepted"]) {
      const ids = (kept.invitations ?? []).filter((row) => row.status === status).map((row) => row.id);
      if (ids.length > 0) await tx.meetingInvitation.updateMany({ where: { id: { in: ids }, status: "revoked", meetingRecord: { organizationId } }, data: { status } });
    }
    return { ok: true as const, data: undefined };
  }, { timeout: 30_000, maxWait: 10_000 });
  await writeAudit({ userId: actorId, organizationId, action: "org.member.reactivate", targetType: "user", targetId: targetUserId, outcome: result.ok ? "success" : "denied", metadata: result.ok ? undefined : { code: result.code } });
  return result;
}

/** Ends a suspension for good: they are out, and can be invited again. */
export async function removeSuspended(actorId: string, organizationId: string, targetUserId: string): Promise<OrgResult> {
  const auth = await authorize(actorId, organizationId, "invitations.manage");
  if (!auth.ok) return auth;
  const held = await prisma.suspendedMember.findUnique({ where: { organizationId_userId: { organizationId, userId: targetUserId } } });
  if (!held) return fail("not-found", "That person isn't suspended.");
  if (!canManageMember(auth.data.role, isOrgRole(held.role) ? held.role : "member", "remove")) return fail("forbidden", "You don't have permission to remove this member.");
  await prisma.suspendedMember.deleteMany({ where: { id: held.id } });
  await writeAudit({ userId: actorId, organizationId, action: "org.member.remove", targetType: "user", targetId: targetUserId, metadata: { suspended: true } });
  return { ok: true, data: undefined };
}

export interface SuspendedView {
  userId: string;
  name: string;
  email: string;
  role: OrgRole;
  since: string;
}
export async function listSuspended(actorId: string, organizationId: string): Promise<OrgResult<SuspendedView[]>> {
  const auth = await authorize(actorId, organizationId, "invitations.manage");
  if (!auth.ok) return auth;
  const rows = await prisma.suspendedMember.findMany({ where: { organizationId }, orderBy: { createdAt: "desc" }, select: { role: true, createdAt: true, user: { select: { id: true, name: true, email: true } } } });
  return { ok: true, data: rows.map((row) => ({ userId: row.user.id, name: row.user.name, email: row.user.email, role: isOrgRole(row.role) ? row.role : "member", since: row.createdAt.toISOString() })) };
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

  const { inviteDomains } = await getOrgPolicy(organizationId);
  if (inviteDomains.length > 0 && !inviteDomains.includes(email.split("@")[1]!)) {
    return fail("forbidden", `This organization only invites addresses at ${inviteDomains.join(", ")}.`);
  }

  const token = randomBytes(32).toString("base64url");
  const result = await prisma.$transaction(async (tx) => {
    await lockOrg(tx, organizationId);
    const onHold = await tx.suspendedMember.findFirst({ where: { organizationId, user: { email } }, select: { id: true } });
    if (onHold) return fail<{ invitation: InvitationView; token: string }>("conflict", "That person is suspended here. Reactivate them instead.");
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

/** Open invitations sent to the confirmed address of the signed-in user. */
export async function invitationsFor(user: { email: string; emailVerifiedAt: Date | null }): Promise<{ id: string; organizationName: string; role: OrgRole }[]> {
  if (!user.emailVerifiedAt) return [];
  const rows = await prisma.organizationInvitation.findMany({
    where: { email: user.email.toLowerCase(), acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true, role: true, organization: { select: { name: true } } },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  return rows.map((row) => ({ id: row.id, organizationName: row.organization.name, role: isOrgRole(row.role) ? row.role : "member" }));
}

/** Accepts an invitation for the signed-in user. Single use, email-bound, expiring. */
export async function acceptInvitation(
  user: { id: string; email: string; emailVerifiedAt: Date | null },
  invitation: string | { id: string },
): Promise<OrgResult<{ organizationId: string }>> {
  // Either the link, or one of the invitations listed for the confirmed address of the account.
  const where = typeof invitation === "string" ? { tokenHash: hashInviteToken(invitation) } : { id: invitation.id };
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.organizationInvitation.findUnique({ where });
    if (!row) return fail<{ organizationId: string }>("not-found", "This invitation link isn't valid.");
    await lockOrg(tx, row.organizationId);
    if (row.email !== user.email.toLowerCase()) {
      return fail<{ organizationId: string }>("forbidden", "This invitation was sent to a different email address. Sign in with that address to accept it.");
    }
    if (!user.emailVerifiedAt) return fail<{ organizationId: string }>("forbidden", "Confirm your email address first.");
    if ((await tx.suspendedMember.count({ where: { organizationId: row.organizationId, userId: user.id } })) > 0) {
      return fail<{ organizationId: string }>("forbidden", "Your access to this organization is on hold. Ask one of its admins.");
    }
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
