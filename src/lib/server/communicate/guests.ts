import { randomBytes } from "node:crypto";
import type { PolicyView } from "@/lib/communicate/model";
import { validateEmail } from "@/lib/validation";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { hashInviteToken } from "@/lib/server/orgs/service";
import { getMembership } from "@/lib/server/tenant";
import { done, fail, isOrgAdmin, loadAccess, loadPolicy, NO_CONVERSATION, policyOf, TX, type Result, type Viewer } from "./access";
import { afterRemoval } from "./conversations";
import { publish } from "./events";
import { appendSystem } from "./messages";

/**
 * People from outside: clients, partners, vendors.
 *
 * A guest never becomes a member of the organization. They get a ChatGuest
 * row, which only allows them to be put into conversations, and see exactly
 * the conversations they were put into, from that moment on unless the
 * earlier history was shared on purpose.
 *
 * Invitations follow the rules of organization invitations: the link is
 * shown once, only its hash is stored, it is bound to one address, works
 * once, and expires. Nothing is mailed from here; whoever invites sends it.
 */

export const INVITE_DAYS = [1, 7, 30] as const;
const NO_INVITE = fail("not-found", "This invitation link isn't valid.");

export interface InviteView {
  id: string;
  email: string;
  company: string;
  status: "pending" | "accepted" | "revoked" | "expired";
  createdAt: string;
  expiresAt: string;
  where: string;
}

const statusOf = (row: { acceptedAt: Date | null; revokedAt: Date | null; expiresAt: Date }): InviteView["status"] =>
  row.acceptedAt ? "accepted" : row.revokedAt ? "revoked" : row.expiresAt <= new Date() ? "expired" : "pending";

export interface InviteInput {
  email: string;
  company: string;
  days: number;
  conversationId?: string;
  spaceId?: string;
}

/** Whether this person lets guests into a space or conversation, and what it is called. */
async function mayInvite(viewer: Viewer, input: { conversationId?: string; spaceId?: string }): Promise<Result<{ organizationId: string; name: string }>> {
  if (input.conversationId) {
    const access = await loadAccess(viewer.id, input.conversationId);
    if (!access) return NO_CONVERSATION;
    if (!access.can.inviteGuests) return fail("forbidden", access.kind === "direct" ? "Guests can be invited to groups and channels." : "Only admins can invite guests here.");
    return done({ organizationId: access.organizationId, name: access.kind === "channel" ? `#${access.name}` : access.name || "a group" });
  }
  const space = input.spaceId ? await prisma.chatSpace.findFirst({ where: { id: input.spaceId, archivedAt: null } }) : null;
  const membership = space && (await getMembership(viewer.id, space.organizationId));
  if (!space || !membership) return fail("not-found", "This space doesn't exist anymore.");
  if (!isOrgAdmin(membership.role) && (await loadPolicy(space.organizationId)).inviteGuests !== "everyone") return fail("forbidden", "Only admins can invite guests.");
  return done({ organizationId: space.organizationId, name: space.name });
}

export async function inviteGuest(viewer: Viewer, input: InviteInput): Promise<Result<{ token: string; invite: InviteView }>> {
  const allowed = await mayInvite(viewer, input);
  if (!allowed.ok) return allowed;
  const { organizationId, name } = allowed.data;
  const email = input.email.trim().toLowerCase();
  if (validateEmail(email) !== null) return fail("invalid", "Enter a valid email address.");
  if (await prisma.membership.findFirst({ where: { organizationId, user: { email } }, select: { id: true } })) return fail("conflict", "This person is a member of your organization. Add them directly.");
  const token = randomBytes(32).toString("base64url");
  const days = (INVITE_DAYS as readonly number[]).includes(input.days) ? input.days : 7;
  const target = { conversationId: input.conversationId ?? null, spaceId: input.conversationId ? null : (input.spaceId ?? null) };
  const row = await prisma.$transaction(async (tx) => {
    // One live link per address and place: a new one replaces the last.
    await tx.chatInvite.updateMany({ where: { organizationId, email, ...target, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    return tx.chatInvite.create({ data: { organizationId, ...target, email, company: input.company.trim(), tokenHash: hashInviteToken(token), invitedById: viewer.id, expiresAt: new Date(Date.now() + days * 86_400_000) } });
  }, TX);
  await writeAudit({ userId: viewer.id, organizationId, action: "chat.guest.invite", targetType: "invitation", targetId: row.id });
  return done({ token, invite: inviteView(row, name) });
}

const inviteView = (row: { id: string; email: string; company: string; createdAt: Date; expiresAt: Date; acceptedAt: Date | null; revokedAt: Date | null }, where: string): InviteView => ({
  id: row.id, email: row.email, company: row.company, status: statusOf(row), createdAt: row.createdAt.toISOString(), expiresAt: row.expiresAt.toISOString(), where,
});

export async function listInvites(viewer: Viewer, target: { conversationId?: string; spaceId?: string }): Promise<Result<InviteView[]>> {
  const allowed = await mayInvite(viewer, target);
  if (!allowed.ok) return allowed;
  const rows = await prisma.chatInvite.findMany({ where: target.conversationId ? { conversationId: target.conversationId } : { spaceId: target.spaceId }, orderBy: { createdAt: "desc" }, take: 100 });
  return done(rows.map((row) => inviteView(row, allowed.data.name)));
}

export async function revokeInvite(viewer: Viewer, inviteId: string): Promise<Result> {
  const row = await prisma.chatInvite.findUnique({ where: { id: inviteId } });
  if (!row) return NO_INVITE;
  const allowed = await mayInvite(viewer, { conversationId: row.conversationId ?? undefined, spaceId: row.spaceId ?? undefined });
  if (!allowed.ok) return NO_INVITE;
  const { count } = await prisma.chatInvite.updateMany({ where: { id: inviteId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  if (count === 0) return fail("conflict", "This invitation was already used or withdrawn.");
  await writeAudit({ userId: viewer.id, organizationId: row.organizationId, action: "chat.guest.invite.revoke", targetType: "invitation", targetId: inviteId });
  return done(undefined);
}

/** A link is only as good as the person who gave it: it ends when they leave the organization. */
const vouchedFor = async (row: { invitedById: string | null; organizationId: string }) => row.invitedById !== null && (await getMembership(row.invitedById, row.organizationId)) !== null;
const WITHDRAWN = "This invitation has expired or was withdrawn.";

export async function previewInvite(token: string): Promise<Result<{ organizationName: string; email: string; invitedBy: string; where: string }>> {
  const row = await prisma.chatInvite.findUnique({ where: { tokenHash: hashInviteToken(token) }, include: { organization: { select: { name: true } }, space: { select: { name: true } } } });
  if (!row) return NO_INVITE;
  const status = statusOf(row);
  if (status !== "pending") return fail("expired", status === "accepted" ? "This invitation was already used." : WITHDRAWN);
  if (!(await vouchedFor(row))) return fail("expired", WITHDRAWN);
  const [conversation, inviter] = await Promise.all([
    row.conversationId ? prisma.chatConversation.findUnique({ where: { id: row.conversationId }, select: { name: true, kind: true, archivedAt: true } }) : null,
    row.invitedById ? prisma.user.findUnique({ where: { id: row.invitedById }, select: { name: true } }) : null,
  ]);
  if (row.conversationId && (!conversation || conversation.archivedAt)) return fail("expired", "The conversation this invitation was for is closed.");
  return done({ organizationName: row.organization.name, email: row.email, invitedBy: inviter?.name ?? "Somebody", where: conversation ? (conversation.kind === "channel" ? `#${conversation.name}` : conversation.name || "a group") : (row.space?.name ?? "") });
}

export async function acceptInvite(user: Viewer & { emailVerifiedAt: Date | null }, token: string): Promise<Result<{ conversationId: string | null }>> {
  const row = await prisma.chatInvite.findUnique({ where: { tokenHash: hashInviteToken(token) } });
  if (!row) return NO_INVITE;
  if (row.email !== user.email.toLowerCase()) return fail("forbidden", "This invitation was sent to a different email address. Sign in with that address to accept it.");
  if (!user.emailVerifiedAt) return fail("forbidden", "Confirm your email address first.");
  if (!(await vouchedFor(row))) return fail("expired", WITHDRAWN);
  const member = await getMembership(user.id, row.organizationId);
  // A space opens its shared channels: those meant for guests carry its id.
  const rooms = await prisma.chatConversation.findMany({ where: { archivedAt: null, ...(row.conversationId ? { id: row.conversationId } : { spaceId: row.spaceId ?? "-", visibility: { not: "public" } }) }, select: { id: true, kind: true, category: true } });
  const result = await prisma.$transaction(async (tx) => {
    const claimed = await tx.chatInvite.updateMany({ where: { id: row.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, data: { acceptedAt: new Date(), acceptedById: user.id } });
    if (claimed.count === 0) return fail("expired", "This invitation was already used, has expired, or was withdrawn.");
    if (!member) {
      await tx.chatGuest.upsert({
        where: { organizationId_userId: { organizationId: row.organizationId, userId: user.id } },
        create: { organizationId: row.organizationId, userId: user.id, company: row.company, invitedById: row.invitedById },
        update: { revokedAt: null, company: row.company, invitedById: row.invitedById },
      });
    }
    for (const room of rooms) {
      const current = await tx.chatConversation.findUniqueOrThrow({ where: { id: room.id }, select: { lastSeq: true } });
      await tx.chatMember.createMany({
        data: [{ conversationId: room.id, userId: user.id, kind: member ? "member" : "guest", addedById: row.invitedById, notify: "all", historyFromSeq: current.lastSeq, lastReadSeq: current.lastSeq, deliveredSeq: current.lastSeq }],
        skipDuplicates: true,
      });
    }
    return done({ conversationId: rooms[0]?.id ?? null });
  }, TX);
  await writeAudit({ userId: user.id, organizationId: row.organizationId, action: "chat.guest.accept", targetType: "invitation", targetId: row.id, outcome: result.ok ? "success" : "denied" });
  if (result.ok) {
    for (const room of rooms) await appendSystem(room.id, user, { event: member ? "joined" : "guest-joined", value: row.company });
    publish([user.id], { k: "list" });
  }
  return result;
}

export interface GuestView {
  userId: string;
  name: string;
  email: string;
  company: string;
  since: string;
  conversations: { id: string; name: string }[];
}

async function requireAdmin(viewer: Viewer, organizationId: string): Promise<Result<{ name: string }>> {
  const membership = await getMembership(viewer.id, organizationId);
  if (!membership) return fail("not-found", "Organization not found.");
  if (!isOrgAdmin(membership.role)) return fail("forbidden", "Only admins of the organization can do that.");
  return done({ name: membership.name });
}

export async function listGuests(viewer: Viewer, organizationId: string): Promise<Result<GuestView[]>> {
  const allowed = await requireAdmin(viewer, organizationId);
  if (!allowed.ok) return allowed;
  const rows = await prisma.chatGuest.findMany({
    where: { organizationId, revokedAt: null },
    include: { user: { select: { name: true, email: true, chatMemberships: { where: { conversation: { organizationId } }, select: { conversation: { select: { id: true, name: true, kind: true, visibility: true, members: { where: { userId: viewer.id }, select: { id: true } } } } } } } } },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  return done(
    rows.map((row) => ({
      userId: row.userId, name: row.user.name, email: row.user.email, company: row.company, since: row.createdAt.toISOString(),
      // An admin sees that a guest is in a private conversation, not which one.
      conversations: row.user.chatMemberships.map(({ conversation: room }) => ({ id: room.id, name: room.members.length || room.visibility !== "private" ? (room.kind === "channel" ? `#${room.name}` : room.name || (room.kind === "direct" ? "Direct conversation" : "Group")) : "Private conversation" })),
    })),
  );
}

/** Ends everything at once: seats, running calls, notifications, open links. */
export async function revokeGuest(viewer: Viewer, organizationId: string, userId: string): Promise<Result> {
  const allowed = await requireAdmin(viewer, organizationId);
  if (!allowed.ok) return allowed;
  const guest = await prisma.chatGuest.findUnique({ where: { organizationId_userId: { organizationId, userId } }, include: { user: { select: { name: true, email: true } } } });
  if (!guest || guest.revokedAt) return fail("not-found", "This person has no guest access.");
  const seats = await prisma.chatMember.findMany({ where: { userId, kind: "guest", conversation: { organizationId } }, select: { conversationId: true } });
  const ids = seats.map((row) => row.conversationId);
  await prisma.$transaction([
    prisma.chatGuest.update({ where: { id: guest.id }, data: { revokedAt: new Date() } }),
    prisma.chatMember.deleteMany({ where: { userId, kind: "guest", conversationId: { in: ids } } }),
    prisma.chatInvite.updateMany({ where: { organizationId, email: guest.user.email, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } }),
  ]);
  await afterRemoval(userId, ids);
  for (const id of ids) await appendSystem(id, viewer, { event: "guest-removed", names: [guest.user.name] });
  await writeAudit({ userId: viewer.id, organizationId, action: "chat.guest.revoke", targetType: "user", targetId: userId });
  return done(undefined);
}

/* ─── Spaces ──────────────────────────────────────────────────────────────── */

export interface SpaceView {
  id: string;
  name: string;
  description: string;
  kind: string;
  archived: boolean;
  channels: { id: string; name: string; visibility: string; joined: boolean }[];
}

export async function listSpaces(viewer: Viewer, organizationId: string): Promise<Result<SpaceView[]>> {
  if (!(await getMembership(viewer.id, organizationId))) return done([]);
  const rows = await prisma.chatSpace.findMany({
    where: { organizationId },
    include: { conversations: { where: { archivedAt: null, OR: [{ visibility: { in: ["public", "restricted"] } }, { members: { some: { userId: viewer.id } } }] }, select: { id: true, name: true, visibility: true, members: { where: { userId: viewer.id }, select: { id: true } } }, orderBy: { name: "asc" } } },
    orderBy: { name: "asc" },
  });
  return done(rows.map((row) => ({ id: row.id, name: row.name, description: row.description, kind: row.kind, archived: row.archivedAt !== null, channels: row.conversations.map((room) => ({ id: room.id, name: room.name, visibility: room.visibility, joined: room.members.length > 0 })) })));
}

/** A space comes with one channel to share: private to the people in it. */
export async function createSpace(viewer: Viewer, organizationId: string, input: { name: string; description: string; kind: string }): Promise<Result<{ id: string }>> {
  const membership = await getMembership(viewer.id, organizationId);
  if (!membership) return fail("not-found", "Organization not found.");
  if (!isOrgAdmin(membership.role) && (await loadPolicy(organizationId)).inviteGuests !== "everyone") return fail("forbidden", "Only admins can create spaces for guests.");
  const row = await prisma.chatSpace.create({ data: { organizationId, name: input.name.trim(), description: input.description.trim(), kind: input.kind, createdById: viewer.id } });
  await writeAudit({ userId: viewer.id, organizationId, action: "chat.space.create", targetType: "space", targetId: row.id });
  return done({ id: row.id });
}

export async function updateSpace(viewer: Viewer, spaceId: string, change: { name?: string; description?: string; archived?: boolean }): Promise<Result> {
  const space = await prisma.chatSpace.findUnique({ where: { id: spaceId } });
  const membership = space && (await getMembership(viewer.id, space.organizationId));
  if (!space || !membership) return fail("not-found", "This space doesn't exist anymore.");
  if (!isOrgAdmin(membership.role) && space.createdById !== viewer.id) return fail("forbidden", "Only admins, or whoever created it, can change this space.");
  await prisma.chatSpace.update({
    where: { id: spaceId },
    data: { ...(change.name !== undefined ? { name: change.name.trim() } : {}), ...(change.description !== undefined ? { description: change.description.trim() } : {}), ...(change.archived !== undefined ? { archivedAt: change.archived ? new Date() : null } : {}) },
  });
  if (change.archived) await prisma.chatInvite.updateMany({ where: { spaceId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  await writeAudit({ userId: viewer.id, organizationId: space.organizationId, action: "chat.space.update", targetType: "space", targetId: spaceId });
  return done(undefined);
}

/* ─── The organization's rules ────────────────────────────────────────────── */

export async function getPolicy(viewer: Viewer, organizationId: string): Promise<Result<PolicyView & { editable: boolean }>> {
  const membership = await getMembership(viewer.id, organizationId);
  if (!membership) return fail("not-found", "Organization not found.");
  return done({ ...(await loadPolicy(organizationId)), editable: isOrgAdmin(membership.role) });
}

export async function savePolicy(viewer: Viewer, organizationId: string, change: Partial<PolicyView>): Promise<Result<PolicyView>> {
  const allowed = await requireAdmin(viewer, organizationId);
  if (!allowed.ok) return allowed;
  const row = await prisma.chatPolicy.upsert({ where: { organizationId }, create: { organizationId, ...change }, update: change });
  await writeAudit({ userId: viewer.id, organizationId, action: "chat.policy.update", metadata: { ...change } });
  return done(policyOf(row as Partial<PolicyView>));
}

