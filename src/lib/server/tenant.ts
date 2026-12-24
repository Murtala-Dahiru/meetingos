import { cache } from "react";
import { cookies } from "next/headers";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/server/db";
import { getSessionClaims, getSessionUser, type SessionUser } from "@/lib/server/session";

/**
 * Organization tenancy — request context and permission rules.
 * Design: docs/TENANCY-ARCHITECTURE.md.
 *
 * The active organization comes from an HttpOnly cookie, but the cookie is a
 * preference, never an authority: it is honoured only if the user is a member
 * right now, otherwise we fall back to the personal workspace.
 */

export type OrgRole = "owner" | "admin" | "member";
export const ORG_ROLES: readonly OrgRole[] = ["owner", "admin", "member"];
export const ACTIVE_ORG_COOKIE = "mo_active_org";

export interface OrgMembership {
  organizationId: string;
  name: string;
  personal: boolean;
  role: OrgRole;
}

export interface TenantContext {
  user: SessionUser;
  organization: { id: string; name: string; personal: boolean };
  role: OrgRole;
  memberships: OrgMembership[];
}

export function isOrgRole(value: unknown): value is OrgRole {
  return typeof value === "string" && (ORG_ROLES as readonly string[]).includes(value);
}

export async function listMemberships(userId: string): Promise<OrgMembership[]> {
  const rows = await prisma.membership.findMany({
    where: { userId },
    select: { role: true, organization: { select: { id: true, name: true, personal: true } } },
    orderBy: { createdAt: "asc" },
  });
  return rows
    .map((row) => ({
      organizationId: row.organization.id,
      name: row.organization.name,
      personal: row.organization.personal,
      role: (isOrgRole(row.role) ? row.role : "member") as OrgRole,
    }))
    .sort((a, b) => Number(b.personal) - Number(a.personal));
}

/** Creates the personal workspace if a user somehow has none (self-healing). */
export async function ensurePersonalOrganization(userId: string): Promise<string> {
  const existing = await prisma.membership.findFirst({
    where: { userId, organization: { personal: true } },
    select: { organizationId: true },
  });
  if (existing) return existing.organizationId;
  const org = await prisma.organization.create({
    data: {
      name: "Personal Workspace",
      personal: true,
      createdById: userId,
      memberships: { create: { userId, role: "owner" } },
    },
    select: { id: true },
  });
  return org.id;
}

/** The user's personal workspace id (for personal-scope records: bookings, synced events). */
export async function personalOrganizationId(userId: string): Promise<string> {
  return ensurePersonalOrganization(userId);
}

/** Resolves user + active organization for this request, or null if signed out. */
export const getTenantContext = cache(async (): Promise<TenantContext | null> => {
  const claims = await getSessionClaims();
  if (!claims) return null;
  // Asked together to save every request a wait. Nothing is used before the session has proved to be live.
  const [user, own] = await Promise.all([getSessionUser(), listMemberships(claims.sub)]);
  if (!user) return null;

  let memberships = user.id === claims.sub ? own : await listMemberships(user.id);
  if (memberships.length === 0) {
    await ensurePersonalOrganization(user.id);
    memberships = await listMemberships(user.id);
  }

  const store = await cookies();
  const preferred = store.get(ACTIVE_ORG_COOKIE)?.value;
  const active =
    memberships.find((m) => m.organizationId === preferred) ??
    memberships.find((m) => m.personal) ??
    memberships[0]!;

  return {
    user,
    organization: { id: active.organizationId, name: active.name, personal: active.personal },
    role: active.role,
    memberships,
  };
});

/** The caller's membership in a specific organization, verified against the database. */
export async function getMembership(userId: string, organizationId: string): Promise<OrgMembership | null> {
  if (!organizationId) return null;
  const row = await prisma.membership.findUnique({
    where: { userId_organizationId: { userId, organizationId } },
    select: { role: true, organization: { select: { id: true, name: true, personal: true } } },
  });
  if (!row) return null;
  return {
    organizationId: row.organization.id,
    name: row.organization.name,
    personal: row.organization.personal,
    role: isOrgRole(row.role) ? row.role : "member",
  };
}

// --- Permission matrix (single source of truth; mirrored in the docs) ---------

export type OrgAction =
  | "org.view"
  | "org.rename"
  | "org.delete"
  | "members.view"
  | "invitations.manage"
  | "audit.view"
  | "policy.manage"
  | "meetings.administer";

const MATRIX: Record<OrgAction, readonly OrgRole[]> = {
  "org.view": ["owner", "admin", "member"],
  "members.view": ["owner", "admin", "member"],
  "org.rename": ["owner", "admin"],
  "invitations.manage": ["owner", "admin"],
  "audit.view": ["owner", "admin"],
  "policy.manage": ["owner", "admin"],
  "meetings.administer": ["owner", "admin"],
  "org.delete": ["owner"],
};

export function can(role: OrgRole, action: OrgAction): boolean {
  return MATRIX[action].includes(role);
}

/** May `actor` grant `role` to someone (invite or role change)? */
export function canAssignRole(actor: OrgRole, role: OrgRole): boolean {
  if (actor === "owner") return true;
  if (actor === "admin") return role !== "owner";
  return false;
}

/** May `actor` change the role of, or remove, a member whose role is `target`? */
export function canManageMember(actor: OrgRole, target: OrgRole, action: "role" | "remove"): boolean {
  if (actor === "owner") return true;
  if (actor === "admin") return action === "role" ? target !== "owner" : target === "member";
  return false;
}

// --- Query scoping helpers ------------------------------------------------------

/**
 * Meetings a user organizes *and whose organization they still belong to*.
 * Use wherever meetings are looked up by organizer, so a departed member
 * stops seeing the organization's meetings.
 */
export function organizedMeetingsWhere(userId: string): Prisma.MeetingRecordWhereInput {
  return { userId, organization: { memberships: { some: { userId } } } };
}

/** Calendar events a user owns in organizations they still belong to. */
export function ownedEventsWhere(userId: string): Prisma.CalendarEventWhereInput {
  return { ownerUserId: userId, organization: { memberships: { some: { userId } } } };
}

// --- Meeting authority ------------------------------------------------------------

export type MeetingAuthority = "organizer" | "org-admin";

/**
 * Organization-derived authority over a meeting:
 * - "organizer": the user organizes it AND is still a member of its organization;
 * - "org-admin": the user is an owner/admin of the meeting's organization.
 * Participant/guest/invitee access is decided separately (it may cross orgs).
 */
export async function meetingAuthority(
  userId: string | null | undefined,
  record: { userId: string; organizationId: string },
): Promise<MeetingAuthority | null> {
  if (!userId) return null;
  const membership = await getMembership(userId, record.organizationId);
  if (!membership) return null;
  if (record.userId === userId) return "organizer";
  return can(membership.role, "meetings.administer") ? "org-admin" : null;
}

/** Organizer authority only (AI and memory paths stay at organizer level). */
export async function isActiveOrganizer(
  userId: string | null | undefined,
  record: { userId: string; organizationId: string },
): Promise<boolean> {
  return (await meetingAuthority(userId, record)) === "organizer";
}
