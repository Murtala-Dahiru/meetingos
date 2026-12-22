/**
 * Organization tenancy — service-level integration tests against real Postgres
 * (throwaway schema). HTTP, Supabase sessions, RLS and DB triggers are covered
 * end to end by scripts/e2e/tenancy.mjs against the real project.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/server/db";
import {
  acceptInvitation,
  changeMemberRole,
  createInvitation,
  createOrganization,
  deleteOrganization,
  hashInviteToken,
  listMembers,
  listOrgAudit,
  removeMember,
  renameOrganization,
  revokeInvitation,
} from "@/lib/server/orgs/service";
import {
  can,
  canAssignRole,
  canManageMember,
  ensurePersonalOrganization,
  meetingAuthority,
  organizedMeetingsWhere,
} from "@/lib/server/tenant";

const tag = randomBytes(3).toString("hex");
type U = { id: string; email: string; emailVerifiedAt: Date | null };
const users: Record<string, U> = {};
let orgA = "";
let orgB = "";

async function mkUser(key: string): Promise<U> {
  const u = await prisma.user.create({
    data: { email: `${key}-${tag}@tenancy.test`, name: key, emailVerifiedAt: new Date() },
  });
  await ensurePersonalOrganization(u.id);
  users[key] = { id: u.id, email: u.email, emailVerifiedAt: u.emailVerifiedAt };
  return users[key]!;
}

/** Invites `user` to `org` as `role` (via `by`) and accepts. */
async function join(by: U, org: string, user: U, role: "owner" | "admin" | "member") {
  const inv = await createInvitation(by.id, org, user.email, role);
  if (!inv.ok) throw new Error(`invite failed: ${inv.message}`);
  const acc = await acceptInvitation(user, inv.data.token);
  if (!acc.ok) throw new Error(`accept failed: ${acc.message}`);
}

async function meetingIn(org: string, organizer: U) {
  const record = await prisma.meetingRecord.create({
    data: { organizationId: org, userId: organizer.id, title: `M ${org.slice(-4)}`, status: "scheduled" },
  });
  const room = await prisma.meetingRoom.create({
    data: { meetingRecordId: record.id, providerRoomId: `room-${record.id}` },
  });
  return { record, room };
}

beforeAll(async () => {
  // Org A: ownerA, adminA, memberA. Org B: ownerB, memberB. Outsider: no org.
  for (const k of ["ownerA", "adminA", "memberA", "ownerB", "memberB", "outsider"]) await mkUser(k);
  const a = await createOrganization(users.ownerA!.id, `Org A ${tag}`);
  const b = await createOrganization(users.ownerB!.id, `Org B ${tag}`);
  if (!a.ok || !b.ok) throw new Error("org setup failed");
  orgA = a.data.id;
  orgB = b.data.id;
  await join(users.ownerA!, orgA, users.adminA!, "admin");
  await join(users.ownerA!, orgA, users.memberA!, "member");
  await join(users.ownerB!, orgB, users.memberB!, "member");
});

afterAll(async () => {
  await prisma.organization.deleteMany({ where: { id: { in: [orgA, orgB] } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `-${tag}@tenancy.test` } } });
  await prisma.$disconnect();
});

describe("permission matrix", () => {
  it("encodes owner > admin > member", () => {
    expect(can("member", "invitations.manage")).toBe(false);
    expect(can("admin", "invitations.manage")).toBe(true);
    expect(can("admin", "org.delete")).toBe(false);
    expect(can("owner", "org.delete")).toBe(true);
    expect(canAssignRole("admin", "owner")).toBe(false);
    expect(canAssignRole("admin", "admin")).toBe(true);
    expect(canManageMember("admin", "owner", "role")).toBe(false);
    expect(canManageMember("admin", "admin", "remove")).toBe(false);
    expect(canManageMember("admin", "member", "remove")).toBe(true);
  });
});

describe("two organizations, multiple roles", () => {
  it("members see their own organization's roster", async () => {
    const list = await listMembers(users.memberA!.id, orgA);
    expect(list.ok && list.data.map((m) => m.role).sort()).toEqual(["admin", "member", "owner"]);
  });

  it("cross-organization access is not found (no existence leak)", async () => {
    expect((await listMembers(users.ownerA!.id, orgB)).ok).toBe(false);
    const res = await listMembers(users.ownerA!.id, orgB);
    expect(!res.ok && res.code).toBe("not-found");
    expect((await renameOrganization(users.ownerA!.id, orgB, "Hijacked")).ok).toBe(false);
    expect((await createInvitation(users.ownerA!.id, orgB, "x@evil.test", "owner")).ok).toBe(false);
    expect((await removeMember(users.ownerA!.id, orgB, users.memberB!.id)).ok).toBe(false);
    expect((await changeMemberRole(users.ownerA!.id, orgB, users.memberB!.id, "owner")).ok).toBe(false);
    expect((await listOrgAudit(users.ownerA!.id, orgB)).ok).toBe(false);
    expect((await listMembers(users.outsider!.id, orgA)).ok).toBe(false);
    const orgBName = await prisma.organization.findUnique({ where: { id: orgB }, select: { name: true } });
    expect(orgBName?.name).toBe(`Org B ${tag}`);
  });

  it("ordinary members cannot administer", async () => {
    const inv = await createInvitation(users.memberA!.id, orgA, "new@tenancy.test", "member");
    expect(!inv.ok && inv.code).toBe("forbidden");
    expect((await renameOrganization(users.memberA!.id, orgA, "Nope")).ok).toBe(false);
    expect((await removeMember(users.memberA!.id, orgA, users.adminA!.id)).ok).toBe(false);
    expect((await listOrgAudit(users.memberA!.id, orgA)).ok).toBe(false);
  });

  it("prevents privilege escalation", async () => {
    // Member promoting self.
    const self = await changeMemberRole(users.memberA!.id, orgA, users.memberA!.id, "owner");
    expect(!self.ok && self.code).toBe("forbidden");
    // Admin promoting self or others to owner, or inviting an owner.
    expect((await changeMemberRole(users.adminA!.id, orgA, users.adminA!.id, "owner")).ok).toBe(false);
    expect((await changeMemberRole(users.adminA!.id, orgA, users.memberA!.id, "owner")).ok).toBe(false);
    expect((await createInvitation(users.adminA!.id, orgA, `own-${tag}@tenancy.test`, "owner")).ok).toBe(false);
    // Admin demoting the owner.
    expect((await changeMemberRole(users.adminA!.id, orgA, users.ownerA!.id, "member")).ok).toBe(false);
    const roles = await prisma.membership.findMany({ where: { organizationId: orgA }, select: { userId: true, role: true } });
    expect(roles.find((r) => r.userId === users.memberA!.id)?.role).toBe("member");
    expect(roles.find((r) => r.userId === users.adminA!.id)?.role).toBe("admin");
    expect(roles.find((r) => r.userId === users.ownerA!.id)?.role).toBe("owner");
  });

  it("admins manage members but not admins; owners manage everyone", async () => {
    expect((await changeMemberRole(users.adminA!.id, orgA, users.memberA!.id, "admin")).ok).toBe(true);
    expect((await changeMemberRole(users.adminA!.id, orgA, users.memberA!.id, "member")).ok).toBe(true);
    expect((await changeMemberRole(users.ownerA!.id, orgA, users.adminA!.id, "member")).ok).toBe(true);
    expect((await changeMemberRole(users.ownerA!.id, orgA, users.adminA!.id, "admin")).ok).toBe(true);
  });

  it("an organization always keeps an owner", async () => {
    const demote = await changeMemberRole(users.ownerA!.id, orgA, users.ownerA!.id, "admin");
    expect(!demote.ok && demote.code).toBe("conflict");
    const leave = await removeMember(users.ownerA!.id, orgA, users.ownerA!.id);
    expect(!leave.ok && leave.code).toBe("conflict");
    expect(await prisma.membership.count({ where: { organizationId: orgA, role: "owner" } })).toBe(1);
  });

  it("concurrent demotions cannot remove the last owners", async () => {
    // Two owners try to demote each other at the same time: one must lose.
    const org = await createOrganization(users.ownerB!.id, `Race ${tag}`);
    if (!org.ok) throw new Error("setup");
    await join(users.ownerB!, org.data.id, users.memberB!, "owner");
    const [r1, r2] = await Promise.all([
      changeMemberRole(users.ownerB!.id, org.data.id, users.memberB!.id, "member"),
      changeMemberRole(users.memberB!.id, org.data.id, users.ownerB!.id, "member"),
    ]);
    expect([r1.ok, r2.ok].filter(Boolean).length).toBe(1);
    expect(await prisma.membership.count({ where: { organizationId: org.data.id, role: "owner" } })).toBe(1);
    await prisma.organization.delete({ where: { id: org.data.id } });
  });
});

describe("invitations", () => {
  it("accept binds to the invited email and is single use", async () => {
    const invitee = await mkUser("invitee");
    const inv = await createInvitation(users.adminA!.id, orgA, invitee.email, "member");
    expect(inv.ok).toBe(true);
    if (!inv.ok) return;
    const stored = await prisma.organizationInvitation.findUnique({ where: { id: inv.data.invitation.id } });
    expect(stored?.tokenHash).toBe(hashInviteToken(inv.data.token));
    expect(stored?.tokenHash).not.toContain(inv.data.token);

    const wrong = await acceptInvitation(users.memberB!, inv.data.token);
    expect(!wrong.ok && wrong.code).toBe("forbidden");
    const unverified = await acceptInvitation({ ...invitee, emailVerifiedAt: null }, inv.data.token);
    expect(unverified.ok).toBe(false);

    const ok = await acceptInvitation(invitee, inv.data.token);
    expect(ok.ok).toBe(true);
    const again = await acceptInvitation(invitee, inv.data.token);
    expect(!again.ok && again.code).toBe("expired");
    const membership = await prisma.membership.findUnique({
      where: { userId_organizationId: { userId: invitee.id, organizationId: orgA } },
    });
    expect(membership?.role).toBe("member");
  });

  it("expired and revoked invitations cannot be accepted", async () => {
    const late = await mkUser("late");
    const inv = await createInvitation(users.ownerA!.id, orgA, late.email, "admin");
    if (!inv.ok) throw new Error("setup");
    await prisma.organizationInvitation.update({
      where: { id: inv.data.invitation.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await acceptInvitation(late, inv.data.token);
    expect(!expired.ok && expired.code).toBe("expired");

    const inv2 = await createInvitation(users.ownerA!.id, orgA, late.email, "member");
    if (!inv2.ok) throw new Error("setup");
    // Revocation from another organization's admin is a no-op.
    expect((await revokeInvitation(users.ownerB!.id, orgB, inv2.data.invitation.id)).ok).toBe(false);
    expect((await revokeInvitation(users.adminA!.id, orgA, inv2.data.invitation.id)).ok).toBe(true);
    const revoked = await acceptInvitation(late, inv2.data.token);
    expect(revoked.ok).toBe(false);
    expect(await prisma.membership.count({ where: { userId: late.id, organizationId: orgA } })).toBe(0);
  });

  it("a fresh invitation replaces an earlier pending one", async () => {
    const twice = await mkUser("twice");
    const first = await createInvitation(users.ownerA!.id, orgA, twice.email, "member");
    const second = await createInvitation(users.ownerA!.id, orgA, twice.email, "member");
    if (!first.ok || !second.ok) throw new Error("setup");
    expect((await acceptInvitation(twice, first.data.token)).ok).toBe(false);
    expect((await acceptInvitation(twice, second.data.token)).ok).toBe(true);
  });

  it("personal workspaces cannot invite", async () => {
    const personal = await ensurePersonalOrganization(users.ownerA!.id);
    const inv = await createInvitation(users.ownerA!.id, personal, "x@tenancy.test", "member");
    expect(inv.ok).toBe(false);
    expect((await removeMember(users.ownerA!.id, personal, users.ownerA!.id)).ok).toBe(false);
    expect((await deleteOrganization(users.ownerA!.id, personal, "Personal Workspace")).ok).toBe(false);
  });
});

describe("tenant-owned meetings", () => {
  it("organizer and org admins have authority only within the org", async () => {
    const { record } = await meetingIn(orgA, users.memberA!);
    expect(await meetingAuthority(users.memberA!.id, record)).toBe("organizer");
    expect(await meetingAuthority(users.ownerA!.id, record)).toBe("org-admin");
    expect(await meetingAuthority(users.adminA!.id, record)).toBe("org-admin");
    expect(await meetingAuthority(users.ownerB!.id, record)).toBeNull();
    expect(await meetingAuthority(users.outsider!.id, record)).toBeNull();
  });

  it("membership revocation removes access to the org's meetings", async () => {
    const leaver = await mkUser("leaver");
    await join(users.ownerA!, orgA, leaver, "member");
    const own = await meetingIn(orgA, leaver);
    const other = await meetingIn(orgA, users.ownerA!);
    await prisma.meetingParticipant.create({
      data: { meetingRoomId: other.room.id, userId: leaver.id, name: "leaver", role: "participant" },
    });
    await prisma.meetingInvitation.create({
      data: { meetingRecordId: other.record.id, email: leaver.email, invitedByUserId: users.ownerA!.id, status: "pending" },
    });
    expect(await prisma.meetingRecord.count({ where: { ...organizedMeetingsWhere(leaver.id), id: own.record.id } })).toBe(1);

    const removed = await removeMember(users.adminA!.id, orgA, leaver.id);
    expect(removed.ok).toBe(true);

    expect(await meetingAuthority(leaver.id, own.record)).toBeNull();
    expect(await prisma.meetingRecord.count({ where: { ...organizedMeetingsWhere(leaver.id), id: own.record.id } })).toBe(0);
    const seat = await prisma.meetingParticipant.findFirst({ where: { meetingRoomId: other.room.id, userId: leaver.id } });
    expect(seat?.removedAt).not.toBeNull();
    const invite = await prisma.meetingInvitation.findFirst({ where: { meetingRecordId: other.record.id, email: leaver.email } });
    expect(invite?.status).toBe("revoked");
    // The organization keeps its data: the admin still has authority.
    expect(await meetingAuthority(users.ownerA!.id, own.record)).toBe("org-admin");
  });

  it("deleting an organization requires the owner and the exact name, and removes its meetings", async () => {
    const temp = await createOrganization(users.ownerB!.id, `Temp ${tag}`);
    if (!temp.ok) throw new Error("setup");
    await join(users.ownerB!, temp.data.id, users.memberB!, "admin");
    const { record } = await meetingIn(temp.data.id, users.memberB!);
    expect((await deleteOrganization(users.memberB!.id, temp.data.id, `Temp ${tag}`)).ok).toBe(false);
    expect((await deleteOrganization(users.ownerB!.id, temp.data.id, "wrong")).ok).toBe(false);
    expect((await deleteOrganization(users.ownerB!.id, temp.data.id, `Temp ${tag}`)).ok).toBe(true);
    expect(await prisma.meetingRecord.count({ where: { id: record.id } })).toBe(0);
    expect(await prisma.membership.count({ where: { organizationId: temp.data.id } })).toBe(0);
  });
});

describe("audit", () => {
  it("records administrative actions per organization", async () => {
    const log = await listOrgAudit(users.ownerA!.id, orgA);
    expect(log.ok).toBe(true);
    if (!log.ok) return;
    const actions = new Set(log.data.map((e) => e.action));
    for (const a of ["org.create", "org.invitation.create", "org.invitation.accept", "org.member.role", "org.member.remove", "org.invitation.revoke"]) {
      expect(actions.has(a)).toBe(true);
    }
    // Denied attempts are audited too.
    expect(log.data.some((e) => e.outcome === "denied")).toBe(true);
    // Org B's log contains nothing from org A.
    const logB = await listOrgAudit(users.ownerB!.id, orgB);
    expect(logB.ok && logB.data.every((e) => !e.targetId || e.targetId !== users.memberA!.id)).toBe(true);
  });
});
