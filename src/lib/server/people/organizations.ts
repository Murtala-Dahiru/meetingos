import type { Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { emailsOf, sharedMeetings, type Viewer } from "./access";
import { OPEN_ACTION } from "./commitments";
import { isUniqueViolation, TX } from "./contacts";
import type { TagView } from "./directory";
import { followUpInclude, followUpView, type FollowUpView } from "./followups";
import { fail, labelKey, literal, normalizeWebsite, type OrganizationCreateInput, type OrganizationUpdateInput, type Result } from "./model";
import { getContactConversations, type ContactThread } from "./profile";
import { pastMeetings } from "./timeline";
import { upcomingMeetings, type UpcomingMeeting } from "./upcoming";

/**
 * Organizations people work for. These are entries in one user's directory,
 * not workspaces of MeetingOS, and nothing is guessed from email domains: a
 * person belongs here because somebody recorded the role.
 */

export interface OrganizationCard {
  id: string;
  name: string;
  website: string | null;
  industry: string | null;
  location: string | null;
  logoToken: string;
  archived: boolean;
  tags: TagView[];
  current: number;
  former: number;
  people: { id: string; name: string; avatarToken: string }[];
}

const tagSelect = { select: { tag: { select: { id: true, label: true, colorToken: true } } } } as const;

export async function listOrganizations(
  userId: string,
  filters: { q?: string | null; tagId?: string | null; archived?: boolean; page?: number } = {},
): Promise<{ organizations: OrganizationCard[]; total: number; page: number; pageSize: number }> {
  const pageSize = 50;
  const page = Math.max(1, filters.page ?? 1);
  const term = filters.q?.trim();
  const match = { contains: literal(term ?? ""), mode: "insensitive" as const };
  const where: Prisma.ContactOrganizationWhereInput = {
    userId,
    archivedAt: filters.archived ? { not: null } : null,
    ...(filters.tagId ? { tags: { some: { tagId: filters.tagId } } } : {}),
    ...(term ? { OR: [{ name: match }, { industry: match }, { location: match }, { website: match }, { tags: { some: { tag: { label: match } } } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.contactOrganization.findMany({
      where,
      include: {
        tags: tagSelect,
        affiliations: {
          where: { contact: { mergedIntoId: null, archivedAt: null } },
          orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
          select: { endDate: true, contact: { select: { id: true, name: true, avatarToken: true } } },
        },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.contactOrganization.count({ where }),
  ]);
  const now = new Date();
  return {
    total,
    page,
    pageSize,
    organizations: rows.map((row) => {
      const current = row.affiliations.filter((item) => !item.endDate || item.endDate > now);
      return {
        id: row.id,
        name: row.name,
        website: row.website,
        industry: row.industry,
        location: row.location,
        logoToken: row.logoToken,
        archived: row.archivedAt !== null,
        tags: row.tags.map((item) => item.tag),
        current: current.length,
        former: row.affiliations.length - current.length,
        people: current.slice(0, 4).map((item) => item.contact),
      };
    }),
  };
}

const ownTagIds = async (userId: string, ids: string[]) => (ids.length ? (await prisma.contactTag.findMany({ where: { userId, id: { in: ids } }, select: { id: true } })).map((tag) => tag.id) : []);
const NAME_TAKEN = "You already have an organization with this name.";

const fieldsOf = (input: OrganizationUpdateInput) => ({
  ...(input.website !== undefined ? { website: normalizeWebsite(input.website) } : {}),
  ...(input.industry !== undefined ? { industry: input.industry || null } : {}),
  ...(input.description !== undefined ? { description: input.description } : {}),
  ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
  ...(input.email !== undefined ? { email: input.email || null } : {}),
  ...(input.location !== undefined ? { location: input.location || null } : {}),
  ...(input.logoToken !== undefined ? { logoToken: input.logoToken } : {}),
  ...(input.notes !== undefined ? { notes: input.notes } : {}),
});

export async function createOrganization(userId: string, input: OrganizationCreateInput): Promise<Result<{ organizationId: string }>> {
  const tagIds = await ownTagIds(userId, input.tagIds ?? []);
  try {
    const created = await prisma.contactOrganization.create({
      data: { userId, name: input.name, nameKey: labelKey(input.name), ...fieldsOf(input), tags: { create: tagIds.map((tagId) => ({ tagId })) } },
      select: { id: true },
    });
    await writeAudit({ userId, action: "contact-organization.create", targetType: "contact-organization", targetId: created.id });
    return { ok: true, organizationId: created.id };
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", NAME_TAKEN);
    throw error;
  }
}

export async function updateOrganization(userId: string, id: string, input: OrganizationUpdateInput): Promise<Result> {
  const existing = await prisma.contactOrganization.findFirst({ where: { id, userId }, select: { name: true } });
  if (!existing) return fail("not-found", "Organization not found.");
  const tagIds = input.tagIds ? await ownTagIds(userId, input.tagIds) : null;
  const renamed = input.name !== undefined && input.name !== existing.name ? input.name : null;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.contactOrganization.update({
        where: { id },
        data: {
          ...fieldsOf(input),
          ...(renamed ? { name: renamed, nameKey: labelKey(renamed) } : {}),
          ...(input.archived !== undefined ? { archivedAt: input.archived ? new Date() : null } : {}),
        },
      });
      // The name is repeated on the people whose main role is here.
      if (renamed) await tx.contact.updateMany({ where: { userId, affiliations: { some: { organizationId: id, isPrimary: true, endDate: null } } }, data: { organization: renamed } });
      if (tagIds) {
        await tx.contactOrganizationTag.deleteMany({ where: { organizationId: id, tagId: { notIn: tagIds } } });
        await tx.contactOrganizationTag.createMany({ skipDuplicates: true, data: tagIds.map((tagId) => ({ organizationId: id, tagId })) });
      }
    }, TX);
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", NAME_TAKEN);
    throw error;
  }
  await writeAudit({ userId, action: input.archived === undefined ? "contact-organization.update" : input.archived ? "contact-organization.archive" : "contact-organization.restore", targetType: "contact-organization", targetId: id });
  return { ok: true };
}

/** Deletes the organization and the roles in it. The people stay. */
export async function deleteOrganization(userId: string, id: string): Promise<Result> {
  const deleted = await prisma.$transaction(async (tx) => {
    await tx.contact.updateMany({ where: { userId, affiliations: { some: { organizationId: id, isPrimary: true } } }, data: { organization: null } });
    return (await tx.contactOrganization.deleteMany({ where: { id, userId } })).count;
  }, TX);
  if (deleted === 0) return fail("not-found", "Organization not found.");
  await writeAudit({ userId, action: "contact-organization.delete", targetType: "contact-organization", targetId: id });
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
    archived: boolean;
    tags: TagView[];
  };
  people: { id: string; name: string; emailAddress: string; avatarToken: string; role: string; startDate: string | null; endDate: string | null; current: boolean; lastInteractionAt: string | null }[];
}

export async function getOrganizationProfile(userId: string, id: string): Promise<OrganizationProfile | null> {
  const row = await prisma.contactOrganization.findFirst({
    where: { id, userId },
    include: {
      tags: tagSelect,
      affiliations: {
        where: { contact: { mergedIntoId: null, archivedAt: null } },
        include: { contact: { select: { id: true, name: true, title: true, emailAddress: true, avatarToken: true, lastInteractionAt: true } } },
        orderBy: { contact: { name: "asc" } },
      },
    },
  });
  if (!row) return null;
  const now = new Date();
  return {
    organization: {
      id: row.id,
      name: row.name,
      website: row.website && normalizeWebsite(row.website),
      industry: row.industry,
      description: row.description,
      phone: row.phone,
      email: row.email,
      location: row.location,
      logoToken: row.logoToken,
      notes: row.notes,
      archived: row.archivedAt !== null,
      tags: row.tags.map((item) => item.tag),
    },
    people: row.affiliations.map((item) => ({
      id: item.contact.id,
      name: item.contact.name,
      emailAddress: item.contact.emailAddress,
      avatarToken: item.contact.avatarToken,
      role: item.title || (item.isPrimary ? (item.contact.title ?? "") : ""),
      startDate: item.startDate?.toISOString() ?? null,
      endDate: item.endDate?.toISOString() ?? null,
      current: !item.endDate || item.endDate > now,
      lastInteractionAt: item.contact.lastInteractionAt?.toISOString() ?? null,
    })),
  };
}

export interface OrganizationActivity {
  upcoming: UpcomingMeeting[];
  past: { key: string; title: string; startUtc: string; href: string }[];
  threads: ContactThread[];
  followUps: FollowUpView[];
  actions: { id: string; title: string; ownerName: string; dueAt: string | null; overdue: boolean; meetingId: string; meetingTitle: string }[];
}

/** What happened with people who work here now. Former colleagues are left out. */
export async function getOrganizationActivity(viewer: Viewer, id: string): Promise<OrganizationActivity | null> {
  const row = await prisma.contactOrganization.findFirst({
    where: { id, userId: viewer.id },
    select: {
      affiliations: {
        where: { contact: { mergedIntoId: null }, OR: [{ endDate: null }, { endDate: { gt: new Date() } }] },
        select: { contactId: true, contact: { select: { emailAddress: true, identities: { select: { kind: true, value: true } } } } },
      },
    },
  });
  if (!row) return null;
  const emails = [...new Set(row.affiliations.flatMap((item) => emailsOf(item.contact)))];
  if (emails.length === 0) return { upcoming: [], past: [], threads: [], followUps: [], actions: [] };
  const now = new Date();
  const meetings = await sharedMeetings(viewer, emails);
  const titleOf = new Map(meetings.map((meeting) => [meeting.id, meeting.title]));
  const accounts = (await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } })).map((user) => user.id);
  const [upcoming, past, { threads }, followUps, actions] = await Promise.all([
    upcomingMeetings(viewer, emails).then((items) => items.slice(0, 5)),
    pastMeetings(viewer, emails, meetings, new Date(now.getTime() - 730 * 86_400_000), now),
    getContactConversations(viewer.id, emails),
    prisma.followUp.findMany({
      where: { userId: viewer.id, contactId: { in: row.affiliations.map((item) => item.contactId) }, status: { in: ["open", "snoozed"] }, origin: { not: "ai-suggested" } },
      include: followUpInclude,
      orderBy: { dueAt: { sort: "asc", nulls: "last" } },
      take: 10,
    }),
    accounts.length && meetings.length
      ? prisma.meetingAction.findMany({ where: { meetingRecordId: { in: [...titleOf.keys()] }, ownerId: { in: accounts }, status: { in: OPEN_ACTION } }, orderBy: { dueAt: { sort: "asc", nulls: "last" } }, take: 10 })
      : [],
  ]);
  return {
    upcoming,
    past: past.slice(0, 8).map((item) => ({ key: item.key, title: item.title, startUtc: item.at.toISOString(), href: item.href })),
    threads: threads.slice(0, 8),
    followUps: followUps.map((item) => followUpView(item, now)),
    actions: actions.map((item) => ({
      id: item.id,
      title: item.title,
      ownerName: item.ownerName,
      dueAt: item.dueAt?.toISOString() ?? null,
      overdue: item.dueAt !== null && item.dueAt < now,
      meetingId: item.meetingRecordId,
      meetingTitle: titleOf.get(item.meetingRecordId) ?? "",
    })),
  };
}
