import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { getMembership } from "@/lib/server/tenant";
import { fail, literal, type Result } from "./model";

/**
 * A contact its owner lets an organization see. Colleagues read the card:
 * name, role, address, phone, place. The owner keeps the record, and notes,
 * tags and history stay with them. It ends with the owner's membership.
 */

export interface ShareView {
  organizations: { id: string; name: string; shared: boolean }[];
}

export async function listShares(userId: string, contactId: string): Promise<ShareView | null> {
  const contact = await prisma.contact.findFirst({ where: { id: contactId, userId }, select: { shares: { select: { organizationId: true } } } });
  if (!contact) return null;
  const memberships = await prisma.membership.findMany({ where: { userId, organization: { personal: false } }, select: { organization: { select: { id: true, name: true } } }, orderBy: { createdAt: "asc" } });
  return { organizations: memberships.map(({ organization }) => ({ ...organization, shared: contact.shares.some((share) => share.organizationId === organization.id) })) };
}

export async function setShare(userId: string, contactId: string, organizationId: string, shared: boolean): Promise<Result> {
  const [contact, membership] = await Promise.all([
    prisma.contact.findFirst({ where: { id: contactId, userId, mergedIntoId: null }, select: { id: true } }),
    getMembership(userId, organizationId),
  ]);
  if (!contact) return fail("not-found", "Contact not found.");
  if (!membership || membership.personal) return fail("not-found", "Organization not found.");
  if (shared && !(await getOrgPolicy(organizationId)).contactSharing) return fail("forbidden", "Your organization has switched sharing contacts off.");
  if (shared) await prisma.contactShare.createMany({ skipDuplicates: true, data: [{ contactId, organizationId, sharedById: userId }] });
  else await prisma.contactShare.deleteMany({ where: { contactId, organizationId } });
  await writeAudit({ userId, organizationId, action: shared ? "contact.share" : "contact.unshare", targetType: "contact", targetId: contactId });
  return { ok: true };
}

export interface SharedContactView {
  ref: string;
  name: string;
  title: string | null;
  organization: string | null;
  emailAddress: string;
  avatarToken: string;
  sharedBy: string;
  sharedWith: { id: string; name: string };
  mine: boolean;
}

/** Contacts shared with one organization, or with any the viewer belongs to. */
export async function listSharedContacts(userId: string, options: { organizationId?: string | null; q?: string | null; page?: number } = {}): Promise<{ contacts: SharedContactView[]; total: number; page: number; pageSize: number }> {
  const pageSize = 50;
  const page = Math.max(1, Math.floor(options.page ?? 1));
  const words = (options.q ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 6);
  const where = {
    ...(options.organizationId ? { organizationId: options.organizationId } : {}),
    organization: { memberships: { some: { userId } }, NOT: { policy: { contactSharing: false } } },
    contact: {
      archivedAt: null,
      mergedIntoId: null,
      AND: words.map((word) => {
        const match = { contains: literal(word), mode: "insensitive" as const };
        return { OR: [{ name: match }, { emailAddress: match }, { organization: match }, { title: match }] };
      }),
    },
  };
  const [rows, total] = await prisma.$transaction(
    [
      prisma.contactShare.findMany({
        where,
        include: { contact: true, organization: { select: { id: true, name: true } }, sharedBy: { select: { name: true } } },
        orderBy: [{ contact: { name: "asc" } }, { id: "asc" }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      prisma.contactShare.count({ where }),
    ],
  );
  return {
    total,
    page,
    pageSize,
    contacts: rows.map((row) => ({
      ref: row.contact.userId === userId ? row.contactId : `s_${row.contactId}`,
      name: row.contact.name,
      title: row.contact.title || null,
      organization: row.contact.organization || null,
      emailAddress: row.contact.emailAddress,
      avatarToken: row.contact.avatarToken,
      sharedBy: row.sharedBy.name,
      sharedWith: row.organization,
      mine: row.contact.userId === userId,
    })),
  };
}
