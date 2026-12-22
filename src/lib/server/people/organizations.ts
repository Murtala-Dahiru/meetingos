import { prisma } from "@/lib/server/db";
import { organizedMeetingsWhere } from "@/lib/server/tenant";
import { labelKey, type OrganizationCreateInput } from "./model";

/**
 * Contact organizations (Phase 8, Part 6) — professional entities associated
 * with people and interactions. Deliberately separate from the internal
 * tenant Organization model; no automatic tenant mapping, and no assumption
 * that shared email domains imply shared organizations.
 */

export interface OrganizationCard {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  location: string | null;
  logoToken: string;
  peopleCount: number;
  primaryPeople: string[];
}

export async function listOrganizations(userId: string): Promise<OrganizationCard[]> {
  const orgs = await prisma.contactOrganization.findMany({
    where: { userId },
    include: {
      affiliations: {
        where: { contact: { archivedAt: null, mergedIntoId: null } },
        include: { contact: { select: { id: true, name: true } } },
        orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
      },
    },
    orderBy: { name: "asc" },
  });
  return orgs.map((org) => ({
    id: org.id,
    name: org.name,
    website: org.website || null,
    industry: org.industry || null,
    location: org.location || null,
    logoToken: org.logoToken,
    peopleCount: org.affiliations.length,
    primaryPeople: org.affiliations.slice(0, 3).map((a) => a.contact.name),
  }));
}

export async function createOrganization(
  userId: string,
  input: OrganizationCreateInput,
): Promise<{ ok: true; id: string } | { ok: false; code: string; message: string }> {
  const key = labelKey(input.name);
  if (!key) return { ok: false, code: "invalid", message: "Organization name is required." };
  const existing = await prisma.contactOrganization.findUnique({
    where: { userId_nameKey: { userId, nameKey: key } },
    select: { id: true },
  });
  if (existing) return { ok: false, code: "conflict", message: "An organization with that name already exists." };
  const created = await prisma.contactOrganization.create({
    data: {
      userId,
      name: input.name,
      nameKey: key,
      website: input.website || null,
      industry: input.industry || null,
      description: input.description,
      phone: input.phone || null,
      email: input.email || null,
      location: input.location || null,
      logoToken: input.logoToken,
      notes: input.notes,
    },
    select: { id: true },
  });
  return { ok: true, id: created.id };
}

export async function updateOrganization(
  userId: string,
  orgId: string,
  input: Partial<OrganizationCreateInput>,
): Promise<{ ok: true } | { ok: false; code: string; message: string }> {
  const existing = await prisma.contactOrganization.findFirst({ where: { id: orgId, userId }, select: { id: true } });
  if (!existing) return { ok: false, code: "not-found", message: "Organization not found." };
  await prisma.contactOrganization.update({
    where: { id: orgId },
    data: {
      ...(input.name !== undefined ? { name: input.name, nameKey: labelKey(input.name) } : {}),
      ...(input.website !== undefined ? { website: input.website || null } : {}),
      ...(input.industry !== undefined ? { industry: input.industry || null } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
      ...(input.email !== undefined ? { email: input.email || null } : {}),
      ...(input.location !== undefined ? { location: input.location || null } : {}),
      ...(input.logoToken !== undefined ? { logoToken: input.logoToken } : {}),
      ...(input.notes !== undefined ? { notes: input.notes } : {}),
    },
  });
  return { ok: true };
}

export interface OrganizationProfile {
  organization: {
    id: string;
    name: string;
    website: string | null;
    industry: string | null;
    description: string;
    phone: string | null;
    email: string | null;
    location: string | null;
    logoToken: string;
    notes: string;
  };
  people: {
    id: string;
    name: string;
    title: string;
    emailAddress: string;
    avatarToken: string;
    affiliationTitle: string;
    isCurrent: boolean;
    isPrimary: boolean;
    lastInteractionAt: string | null;
  }[];
  upcomingMeetings: { id: string; title: string; startUtc: string; meetingRecordId: string | null }[];
  recentActivity: { kind: string; title: string; at: string; meetingRecordId: string | null; personName: string | null }[];
  openCommitments: { title: string; dueAt: string | null; ownerName: string; meetingRecordId: string | null; status: string }[];
}

export async function getOrganizationProfile(
  userId: string,
  orgId: string,
): Promise<OrganizationProfile | null> {
  const org = await prisma.contactOrganization.findFirst({
    where: { id: orgId, userId },
    include: {
      affiliations: {
        include: {
          contact: {
            include: { identities: { where: { kind: "email" }, select: { value: true } } },
          },
        },
        orderBy: [{ endDate: "asc" }, { isPrimary: "desc" }, { createdAt: "asc" }],
      },
    },
  });
  if (!org) return null;

  const now = new Date();
  const people = org.affiliations.map((a) => {
    const emails = [a.contact.emailAddress.toLowerCase(), ...a.contact.identities.map((i) => i.value)];
    return {
      id: a.contactId,
      name: a.contact.name,
      title: a.contact.title || "",
      emailAddress: a.contact.emailAddress,
      avatarToken: a.contact.avatarToken,
      affiliationTitle: a.title,
      isCurrent: a.endDate == null,
      isPrimary: a.isPrimary,
      lastInteractionAt: a.contact.lastInteractionAt?.toISOString() ?? null,
      emails,
    };
  });
  const allEmails = [...new Set(people.flatMap((p) => p.emails))];

  // Upcoming meetings with any member (own events only — same permission
  // surface as the directory cards).
  const upcoming = await prisma.eventParticipant.findMany({
    where: {
      emailAddress: { in: allEmails },
      event: { ownerUserId: userId, deletedAt: null, status: "confirmed", startUtc: { gte: now } },
    },
    select: { event: { select: { id: true, title: true, startUtc: true, meetingRecord: { select: { id: true } } } } },
    orderBy: { event: { startUtc: "asc" } },
    take: 60,
  });
  const seenEvents = new Set<string>();
  const upcomingMeetings = upcoming
    .filter((p) => (seenEvents.has(p.event.id) ? false : seenEvents.add(p.event.id)))
    .slice(0, 5)
    .map((p) => ({
      id: p.event.id,
      title: p.event.title,
      startUtc: p.event.startUtc.toISOString(),
      meetingRecordId: p.event.meetingRecord?.id ?? null,
    }));

  // Recent activity: decisions/actions from the user's meetings that involve
  // member emails (via calendar participants or invitations).
  const memberMeetingRecords = allEmails.length
    ? await prisma.meetingRecord.findMany({
        where: {
          ...organizedMeetingsWhere(userId),
          OR: [
            { calendarEvent: { participants: { some: { emailAddress: { in: allEmails } } } } },
            { invitations: { some: { email: { in: allEmails } } } },
          ],
        },
        select: { id: true, title: true },
        take: 40,
        orderBy: { updatedAt: "desc" },
      })
    : [];
  const meetingIds = memberMeetingRecords.map((m) => m.id);
  const meetingTitleById = new Map(memberMeetingRecords.map((m) => [m.id, m.title]));

  const [decisions, actions] = await Promise.all([
    meetingIds.length
      ? prisma.meetingDecision.findMany({
          where: { meetingRecordId: { in: meetingIds }, status: "approved" },
          orderBy: { decidedAt: "desc" },
          take: 8,
        })
      : [],
    meetingIds.length
      ? prisma.meetingAction.findMany({
          where: { meetingRecordId: { in: meetingIds }, status: { in: ["proposed", "assigned", "accepted", "blocked"] } },
          orderBy: { updatedAt: "desc" },
          take: 8,
        })
      : [],
  ]);

  const recentActivity = [
    ...decisions.map((d) => ({
      kind: "decision",
      title: d.title,
      at: (d.decidedAt ?? d.createdAt).toISOString(),
      meetingRecordId: d.meetingRecordId,
      personName: null,
    })),
    ...actions.map((a) => ({
      kind: "action",
      title: a.title,
      at: a.updatedAt.toISOString(),
      meetingRecordId: a.meetingRecordId,
      personName: a.ownerName || null,
    })),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 8);

  return {
    organization: {
      id: org.id,
      name: org.name,
      website: org.website || null,
      industry: org.industry || null,
      description: org.description,
      phone: org.phone || null,
      email: org.email || null,
      location: org.location || null,
      logoToken: org.logoToken,
      notes: org.notes,
    },
    people: people.map((p) => ({
      id: p.id,
      name: p.name,
      title: p.title,
      emailAddress: p.emailAddress,
      avatarToken: p.avatarToken,
      affiliationTitle: p.affiliationTitle,
      isCurrent: p.isCurrent,
      isPrimary: p.isPrimary,
      lastInteractionAt: p.lastInteractionAt,
    })),
    upcomingMeetings,
    recentActivity: recentActivity.map((a) => ({
      ...a,
      meetingTitle: a.meetingRecordId ? (meetingTitleById.get(a.meetingRecordId) ?? null) : null,
    })),
    openCommitments: actions.map((a) => ({
      title: a.title,
      dueAt: a.dueAt?.toISOString() ?? null,
      ownerName: a.ownerName || "Unassigned",
      meetingRecordId: a.meetingRecordId,
      status: a.status,
    })),
  };
}
