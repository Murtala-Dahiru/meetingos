import { Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { photosOf } from "@/lib/server/communicate/photos";
import { prisma } from "@/lib/server/db";
import { can, getMembership, isOrgRole, type OrgRole } from "@/lib/server/tenant";
import { isUniqueViolation } from "./contacts";
import { fail, labelKey, literal, type Result } from "./model";
import { profilesOf } from "./profiles";

/** The people of an organization the viewer works in: who does what, in which team. */

export interface OrgPerson {
  userId: string;
  name: string;
  handle: string;
  email: string;
  title: string | null;
  role: OrgRole;
  joinedAt: string;
  photo: string | null;
  teams: { id: string; name: string; isLead: boolean }[];
}

export interface OrgDirectory {
  organization: { id: string; name: string; role: OrgRole; canManage: boolean };
  people: OrgPerson[];
  total: number;
  page: number;
  pageSize: number;
  teams: { id: string; name: string; description: string; members: number }[];
  sharedContacts: number;
}

export async function getOrgDirectory(viewerId: string, organizationId: string, query: { q?: string | null; teamId?: string | null; role?: string | null; page?: number } = {}): Promise<OrgDirectory | null> {
  const membership = await getMembership(viewerId, organizationId);
  // A personal workspace has nobody to list.
  if (!membership || membership.personal) return null;
  const pageSize = 50;
  const page = Math.max(1, Math.floor(query.page ?? 1));
  const words = (query.q ?? "").trim().replace(/^@/, "").split(/\s+/).filter(Boolean).slice(0, 6);
  const where: Prisma.MembershipWhereInput = {
    organizationId,
    ...(isOrgRole(query.role) ? { role: query.role } : {}),
    ...(query.teamId ? { user: { teamSeats: { some: { teamId: query.teamId, team: { organizationId } } } } } : {}),
    AND: words.map((word) => {
      const match = { contains: literal(word), mode: "insensitive" as const };
      return { OR: [{ title: match }, { user: { OR: [{ name: match }, { email: match }, { personProfile: { handle: match } }, { teamSeats: { some: { team: { organizationId, name: match } } } }] } }] };
    }),
  };
  const [rows, total, teams, sharedContacts] = await Promise.all([
    prisma.membership.findMany({
      where,
      select: { role: true, title: true, createdAt: true, user: { select: { id: true, name: true, email: true, teamSeats: { where: { team: { organizationId } }, select: { isLead: true, team: { select: { id: true, name: true } } } } } } },
      orderBy: [{ user: { name: "asc" } }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.membership.count({ where }),
    prisma.organizationTeam.findMany({ where: { organizationId }, orderBy: { name: "asc" }, select: { id: true, name: true, description: true, _count: { select: { members: true } } } }),
    prisma.contactShare.count({ where: { organizationId, contact: { archivedAt: null, mergedIntoId: null } } }),
  ]);
  const ids = rows.map((row) => row.user.id);
  const [profiles, photos] = await Promise.all([profilesOf(ids), photosOf(ids)]);
  return {
    organization: { id: organizationId, name: membership.name, role: membership.role, canManage: can(membership.role, "org.rename") },
    total,
    page,
    pageSize,
    sharedContacts,
    teams: teams.map((team) => ({ id: team.id, name: team.name, description: team.description, members: team._count.members })),
    people: rows.map((row) => ({
      userId: row.user.id,
      name: row.user.name,
      handle: profiles.get(row.user.id)!.handle,
      email: row.user.email,
      title: row.title || null,
      role: isOrgRole(row.role) ? row.role : "member",
      joinedAt: row.createdAt.toISOString(),
      photo: photos.get(row.user.id) ?? null,
      teams: row.user.teamSeats.map((seat) => ({ ...seat.team, isLead: seat.isLead })).sort((a, b) => a.name.localeCompare(b.name)),
    })),
  };
}

/** The organizations the viewer works in, for the top of the Organizations tab. */
export async function myOrganizations(viewerId: string): Promise<{ id: string; name: string; role: OrgRole; title: string | null; people: number; teams: number }[]> {
  const rows = await prisma.membership.findMany({
    where: { userId: viewerId, organization: { personal: false } },
    orderBy: { createdAt: "asc" },
    select: { role: true, title: true, organization: { select: { id: true, name: true, _count: { select: { memberships: true, teams: true } } } } },
  });
  return rows.map((row) => ({ id: row.organization.id, name: row.organization.name, role: isOrgRole(row.role) ? row.role : "member", title: row.title, people: row.organization._count.memberships, teams: row.organization._count.teams }));
}

/** Admins manage teams and titles; everybody writes their own title. */
async function admin(actorId: string, organizationId: string): Promise<Result<{ name: string }>> {
  const membership = await getMembership(actorId, organizationId);
  if (!membership || membership.personal) return fail("not-found", "Organization not found.");
  if (can(membership.role, "org.rename")) return { ok: true, name: membership.name };
  await writeAudit({ userId: actorId, organizationId, action: "org.team.manage", outcome: "denied" });
  return fail("forbidden", "Only owners and admins can change teams.");
}

export async function setMemberTitle(actorId: string, organizationId: string, userId: string, title: string): Promise<Result> {
  if (userId !== actorId) {
    const allowed = await admin(actorId, organizationId);
    if (!allowed.ok) return allowed;
  }
  const { count } = await prisma.membership.updateMany({ where: { organizationId, userId, organization: { personal: false } }, data: { title: title.trim().slice(0, 120) || null } });
  if (count === 0) return fail("not-found", "That person isn't a member of this organization.");
  await writeAudit({ userId: actorId, organizationId, action: "org.member.title", targetType: "user", targetId: userId });
  return { ok: true };
}

export async function saveTeam(actorId: string, organizationId: string, input: { teamId?: string; name: string; description: string }): Promise<Result<{ teamId: string }>> {
  const allowed = await admin(actorId, organizationId);
  if (!allowed.ok) return allowed;
  const data = { name: input.name.trim(), nameKey: labelKey(input.name), description: input.description.trim() };
  if (!data.nameKey) return fail("invalid", "Enter a name for the team.");
  try {
    if (input.teamId) {
      const { count } = await prisma.organizationTeam.updateMany({ where: { id: input.teamId, organizationId }, data });
      if (count === 0) return fail("not-found", "Team not found.");
    }
    const teamId = input.teamId ?? (await prisma.organizationTeam.create({ data: { organizationId, ...data }, select: { id: true } })).id;
    await writeAudit({ userId: actorId, organizationId, action: input.teamId ? "org.team.update" : "org.team.create", targetType: "team", targetId: teamId });
    return { ok: true, teamId };
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", "There is already a team with this name.");
    throw error;
  }
}

export async function deleteTeam(actorId: string, organizationId: string, teamId: string): Promise<Result> {
  const allowed = await admin(actorId, organizationId);
  if (!allowed.ok) return allowed;
  const { count } = await prisma.organizationTeam.deleteMany({ where: { id: teamId, organizationId } });
  if (count === 0) return fail("not-found", "Team not found.");
  await writeAudit({ userId: actorId, organizationId, action: "org.team.delete", targetType: "team", targetId: teamId });
  return { ok: true };
}

export async function setTeamMember(actorId: string, organizationId: string, teamId: string, userId: string, seat: { member: boolean; isLead?: boolean }): Promise<Result> {
  const allowed = await admin(actorId, organizationId);
  if (!allowed.ok) return allowed;
  const [team, member] = await Promise.all([
    prisma.organizationTeam.count({ where: { id: teamId, organizationId } }),
    prisma.membership.count({ where: { organizationId, userId } }),
  ]);
  if (team === 0) return fail("not-found", "Team not found.");
  if (seat.member && member === 0) return fail("not-found", "That person isn't a member of this organization.");
  if (seat.member) await prisma.organizationTeamMember.upsert({ where: { teamId_userId: { teamId, userId } }, create: { teamId, userId, isLead: seat.isLead ?? false }, update: { isLead: seat.isLead ?? false } });
  else await prisma.organizationTeamMember.deleteMany({ where: { teamId, userId } });
  await writeAudit({ userId: actorId, organizationId, action: seat.member ? "org.team.member" : "org.team.member.remove", targetType: "user", targetId: userId, metadata: { teamId } });
  return { ok: true };
}
