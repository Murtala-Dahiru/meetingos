import { Prisma } from "@prisma/client";
import { writeAudit } from "@/lib/server/audit";
import { prisma } from "@/lib/server/db";
import { ownerOfPhone, ownersOfEmails } from "./identities";
import {
  fail,
  isValidEmail,
  labelKey,
  markFields,
  normalizeEmail,
  normalizePhone,
  normalizeWebsite,
  TRACKED_FIELDS,
  type ContactCreateInput,
  type ContactOp,
  type ContactUpdateInput,
  type Result,
} from "./model";

/**
 * Writes to a contact: its fields, addresses, roles and tags. Everything is
 * scoped to the owner, and an address in use elsewhere is refused with the
 * name of the person who has it, never taken over.
 */

type Tx = Prisma.TransactionClient;
/** Several round trips to a distant database fit in this. */
export const TX = { maxWait: 15_000, timeout: 60_000 };

export const isUniqueViolation = (error: unknown): boolean => error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";

async function emailTaken(userId: string, email: string, exceptId?: string): Promise<Result | null> {
  const owner = (await ownersOfEmails(userId, [email])).get(email);
  if (!owner || owner.id === exceptId) return null;
  return fail("conflict", owner.archived ? `${owner.name} has this address and is archived. Restore that person instead.` : `${owner.name} already has this address.`, owner.id);
}

const ownTags = async (userId: string, ids: string[]) =>
  ids.length === 0 ? [] : (await prisma.contactTag.findMany({ where: { userId, id: { in: ids } }, select: { id: true } })).map((tag) => tag.id);

async function organizationNamed(tx: Tx, userId: string, name: string): Promise<{ id: string; name: string }> {
  return tx.contactOrganization.upsert({
    where: { userId_nameKey: { userId, nameKey: labelKey(name) } },
    create: { userId, name: name.trim(), nameKey: labelKey(name) },
    update: {},
    select: { id: true, name: true },
  });
}

/**
 * The organization shown next to a name is the primary current role. The
 * text column repeats it so that search, mail and calendar can read it.
 */
async function refreshOrganization(tx: Tx, contactId: string): Promise<void> {
  const roles = await tx.contactAffiliation.findMany({
    where: { contactId, OR: [{ endDate: null }, { endDate: { gt: new Date() } }] },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
    select: { id: true, isPrimary: true, organization: { select: { name: true } } },
  });
  const main = roles[0];
  await tx.contactAffiliation.updateMany({ where: { contactId, isPrimary: true, ...(main ? { id: { not: main.id } } : {}) }, data: { isPrimary: false } });
  if (main && !main.isPrimary) await tx.contactAffiliation.update({ where: { id: main.id }, data: { isPrimary: true } });
  await tx.contact.update({ where: { id: contactId }, data: { organization: main?.organization.name ?? null } });
}

export async function createContact(userId: string, input: ContactCreateInput): Promise<Result<{ contactId: string }>> {
  const email = normalizeEmail(input.emailAddress);
  const [taken, phoneOwner, tagIds] = await Promise.all([emailTaken(userId, email), ownerOfPhone(userId, input.phone), ownTags(userId, input.tagIds)]);
  if (taken && !taken.ok) return taken;
  const phone = normalizePhone(input.phone);
  try {
    const contactId = await prisma.$transaction(async (tx) => {
      const organization = input.organization ? await organizationNamed(tx, userId, input.organization) : null;
      const contact = await tx.contact.create({
        data: {
          userId,
          emailAddress: email,
          name: input.name,
          title: input.title || null,
          organization: organization?.name ?? null,
          phone: input.phone || null,
          location: input.location || null,
          website: normalizeWebsite(input.website),
          avatarToken: input.avatarToken,
          source: "manual",
          fieldSourcesJson: markFields("{}", TRACKED_FIELDS.filter((field) => input[field]), "manual"),
          identities: {
            create: [
              { userId, kind: "email", value: email, source: "manual", isPrimary: true },
              // A shared switchboard number stays a plain field, not an identity of two people.
              ...(phone && !phoneOwner ? [{ userId, kind: "phone", value: phone, source: "manual", isPrimary: true }] : []),
            ],
          },
          affiliations: organization ? { create: { organizationId: organization.id, title: input.title, isPrimary: true } } : undefined,
          tagAssignments: { create: tagIds.map((tagId) => ({ tagId })) },
          contactNotes: input.note ? { create: { authorId: userId, body: input.note, format: "text" } } : undefined,
        },
        select: { id: true },
      });
      return contact.id;
    }, TX);
    await writeAudit({ userId, action: "contact.create", targetType: "contact", targetId: contactId });
    return { ok: true, contactId };
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", "Somebody with this address was just added. Reload and try again.");
    throw error;
  }
}

export async function updateContact(userId: string, contactId: string, input: ContactUpdateInput): Promise<Result> {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId },
    include: { affiliations: { include: { organization: true } } },
  });
  if (!contact) return fail("not-found", "Contact not found.");
  if (contact.mergedIntoId) return fail("conflict", "This person was merged into another one.", contact.mergedIntoId);

  const email = input.emailAddress === undefined ? null : normalizeEmail(input.emailAddress);
  const newEmail = email && email !== normalizeEmail(contact.emailAddress) ? email : null;
  const [taken, phoneOwner, tagIds] = await Promise.all([
    newEmail ? emailTaken(userId, newEmail, contactId) : null,
    input.phone ? ownerOfPhone(userId, input.phone) : null,
    input.tagIds ? ownTags(userId, input.tagIds) : null,
  ]);
  if (taken && !taken.ok) return taken;

  const changed = TRACKED_FIELDS.filter((field) => input[field] !== undefined && (input[field] || null) !== (contact[field] || null));
  const phone = normalizePhone(input.phone ?? "");
  try {
    await prisma.$transaction(async (tx) => {
      if (newEmail) {
        // The old address stays theirs, so earlier mail keeps its place.
        await tx.contactIdentity.updateMany({ where: { contactId, kind: "email", isPrimary: true }, data: { isPrimary: false } });
        await tx.contactIdentity.createMany({
          skipDuplicates: true,
          data: [normalizeEmail(contact.emailAddress), newEmail].map((value) => ({ userId, contactId, kind: "email", value, source: "manual" })),
        });
        await tx.contactIdentity.updateMany({ where: { contactId, kind: "email", value: newEmail }, data: { isPrimary: true } });
      }
      if (changed.includes("phone")) {
        await tx.contactIdentity.updateMany({ where: { contactId, kind: "phone" }, data: { isPrimary: false } });
        if (phone && !phoneOwner) await tx.contactIdentity.createMany({ skipDuplicates: true, data: [{ userId, contactId, kind: "phone", value: phone, source: "manual", isPrimary: true }] });
        else if (phone && phoneOwner?.id === contactId) await tx.contactIdentity.updateMany({ where: { contactId, kind: "phone", value: phone }, data: { isPrimary: true } });
      }
      await tx.contact.update({
        where: { id: contactId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(newEmail ? { emailAddress: newEmail } : {}),
          ...(input.title !== undefined ? { title: input.title || null } : {}),
          ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
          ...(input.location !== undefined ? { location: input.location || null } : {}),
          ...(input.website !== undefined ? { website: normalizeWebsite(input.website) } : {}),
          ...(input.avatarToken !== undefined ? { avatarToken: input.avatarToken } : {}),
          fieldSourcesJson: markFields(contact.fieldSourcesJson, changed, "manual"),
        },
      });
      if (changed.includes("organization")) {
        if (input.organization) {
          const organization = await organizationNamed(tx, userId, input.organization);
          await tx.contactAffiliation.updateMany({ where: { contactId }, data: { isPrimary: false } });
          await tx.contactAffiliation.upsert({
            where: { contactId_organizationId: { contactId, organizationId: organization.id } },
            create: { contactId, organizationId: organization.id, title: input.title ?? contact.title ?? "", isPrimary: true },
            update: { isPrimary: true, endDate: null },
          });
        } else {
          // Clearing the field ends the role; it does not rewrite history.
          await tx.contactAffiliation.updateMany({ where: { contactId, isPrimary: true, endDate: null }, data: { isPrimary: false, endDate: new Date() } });
        }
        await refreshOrganization(tx, contactId);
      } else if (changed.includes("title")) {
        await tx.contactAffiliation.updateMany({ where: { contactId, isPrimary: true, endDate: null }, data: { title: input.title ?? "" } });
      }
      if (tagIds) {
        await tx.contactTagAssignment.deleteMany({ where: { contactId, tagId: { notIn: tagIds } } });
        await tx.contactTagAssignment.createMany({ skipDuplicates: true, data: tagIds.map((tagId) => ({ contactId, tagId })) });
      }
    }, TX);
  } catch (error) {
    if (isUniqueViolation(error)) return fail("conflict", "Another person already has this address.");
    throw error;
  }
  await writeAudit({ userId, action: "contact.update", targetType: "contact", targetId: contactId, metadata: { fields: [...changed, ...(newEmail ? ["emailAddress"] : [])] } });
  return { ok: true };
}

export async function deleteContact(userId: string, contactId: string): Promise<Result> {
  const { count } = await prisma.contact.deleteMany({ where: { id: contactId, userId } });
  if (count === 0) return fail("not-found", "Contact not found.");
  await writeAudit({ userId, action: "contact.delete", targetType: "contact", targetId: contactId });
  return { ok: true };
}

type RelationOp = Extract<ContactOp, { op: "star" | "archive" | "add-tag" | "remove-tag" | "add-identity" | "remove-identity" | "add-affiliation" | "update-affiliation" | "remove-affiliation" }>;

export async function applyRelationOp(userId: string, contact: { id: string; emailAddress: string; mergedIntoId: string | null }, op: RelationOp): Promise<Result> {
  const contactId = contact.id;
  switch (op.op) {
    case "star":
      await prisma.contact.update({ where: { id: contactId }, data: { isStarred: op.value } });
      return { ok: true };
    case "archive":
      if (contact.mergedIntoId) return fail("conflict", "This entry was merged into someone else. Undo the merge to bring it back.");
      await prisma.contact.update({ where: { id: contactId }, data: { archivedAt: op.value ? new Date() : null } });
      await writeAudit({ userId, action: op.value ? "contact.archive" : "contact.restore", targetType: "contact", targetId: contactId });
      return { ok: true };
    case "add-tag": {
      if ((await ownTags(userId, [op.tagId])).length === 0) return fail("not-found", "Tag not found.");
      await prisma.contactTagAssignment.createMany({ skipDuplicates: true, data: [{ contactId, tagId: op.tagId }] });
      return { ok: true };
    }
    case "remove-tag":
      await prisma.contactTagAssignment.deleteMany({ where: { contactId, tagId: op.tagId } });
      return { ok: true };
    case "add-identity": {
      const value = op.kind === "email" ? normalizeEmail(op.value) : normalizePhone(op.value);
      if (op.kind === "email" ? !isValidEmail(value) : !value) return fail("invalid", op.kind === "email" ? "Enter a valid email address." : "Enter a valid phone number.");
      if (op.kind === "email") {
        const taken = await emailTaken(userId, value, contactId);
        if (taken && !taken.ok) return taken;
      } else {
        const owner = await ownerOfPhone(userId, value);
        if (owner && owner.id !== contactId) return fail("conflict", `${owner.name} already has this number.`, owner.id);
      }
      const { count } = await prisma.contactIdentity.createMany({ skipDuplicates: true, data: [{ userId, contactId, kind: op.kind, value, label: op.label, source: "manual" }] });
      if (count === 0) await prisma.contactIdentity.updateMany({ where: { contactId, kind: op.kind, value }, data: { label: op.label } });
      await writeAudit({ userId, action: "contact.identity.add", targetType: "contact", targetId: contactId, metadata: { kind: op.kind } });
      return { ok: true };
    }
    case "remove-identity": {
      const identity = await prisma.contactIdentity.findFirst({ where: { id: op.identityId, contactId } });
      if (!identity) return fail("not-found", "Address not found.");
      if (identity.kind === "email" && identity.value === normalizeEmail(contact.emailAddress)) {
        return fail("invalid", "This is the main address. Choose another main address first.");
      }
      await prisma.contactIdentity.delete({ where: { id: identity.id } });
      await writeAudit({ userId, action: "contact.identity.remove", targetType: "contact", targetId: contactId, metadata: { kind: identity.kind } });
      return { ok: true };
    }
    case "add-affiliation":
    case "update-affiliation": {
      const dates = { startDate: op.startDate ? new Date(op.startDate) : null, endDate: op.endDate ? new Date(op.endDate) : null };
      if (dates.startDate && dates.endDate && dates.endDate < dates.startDate) return fail("invalid", "The role ends before it starts.");
      const current = !dates.endDate || dates.endDate > new Date();
      const data = { title: op.title, ...dates, isPrimary: op.isPrimary && current };
      if (op.op === "update-affiliation" && (await prisma.contactAffiliation.count({ where: { id: op.affiliationId, contactId } })) === 0) return fail("not-found", "Role not found.");
      await prisma.$transaction(async (tx) => {
        if (data.isPrimary) await tx.contactAffiliation.updateMany({ where: { contactId }, data: { isPrimary: false } });
        if (op.op === "update-affiliation") await tx.contactAffiliation.update({ where: { id: op.affiliationId }, data });
        else {
          const organizationId = (await organizationNamed(tx, userId, op.organizationName)).id;
          await tx.contactAffiliation.upsert({
            where: { contactId_organizationId: { contactId, organizationId } },
            create: { contactId, organizationId, ...data },
            update: data,
          });
        }
        await refreshOrganization(tx, contactId);
      }, TX);
      return { ok: true };
    }
    case "remove-affiliation":
      await prisma.$transaction(async (tx) => {
        await tx.contactAffiliation.deleteMany({ where: { id: op.affiliationId, contactId } });
        await refreshOrganization(tx, contactId);
      }, TX);
      return { ok: true };
  }
}
