import { NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { writeAudit } from "@/lib/server/audit";
import { createContactFollowUp } from "@/lib/server/people/followups";
import {
  identityInputSchema,
  labelKey,
  normalizeEmail,
  normalizePhone,
  noteCreateSchema,
} from "@/lib/server/people/model";

/**
 * The People op endpoint — every durable mutation of a contact's related
 * records (star, archive, tags, identities, affiliations, notes, follow-ups).
 * One zod-validated, ownership-checked, audited path, mirroring the meeting
 * workspace op pattern.
 */

const opSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("star"), value: z.boolean() }),
  z.object({ op: z.literal("archive"), value: z.boolean() }),
  z.object({ op: z.literal("add-tag"), tagId: z.string() }),
  z.object({ op: z.literal("remove-tag"), tagId: z.string() }),
  z.object({ op: z.literal("add-identity"), identity: identityInputSchema }),
  z.object({ op: z.literal("remove-identity"), identityId: z.string() }),
  z.object({
    op: z.literal("add-affiliation"),
    organizationId: z.string().optional(),
    organizationName: z.string().trim().min(1).max(160).optional(),
    title: z.string().trim().max(120).default(""),
    isPrimary: z.boolean().default(false),
    endDate: z.string().datetime().optional().nullable(),
  }),
  z.object({ op: z.literal("remove-affiliation"), affiliationId: z.string() }),
  z.object({ op: z.literal("set-primary-affiliation"), affiliationId: z.string() }),
  z.object({ op: z.literal("add-note"), note: noteCreateSchema }),
  z.object({
    op: z.literal("update-note"),
    noteId: z.string(),
    body: z.string().max(8000).optional(),
    visibility: z.enum(["private", "shared"]).optional(),
    pinned: z.boolean().optional(),
  }),
  z.object({ op: z.literal("delete-note"), noteId: z.string() }),
  z.object({
    op: z.literal("add-follow-up"),
    title: z.string().trim().min(1).max(200),
    detail: z.string().trim().max(2000).optional(),
    dueAt: z.string().datetime().optional().nullable(),
  }),
  z.object({ op: z.literal("complete-follow-up"), followUpId: z.string(), completionNotes: z.string().max(2000).optional() }),
  z.object({ op: z.literal("reopen-follow-up"), followUpId: z.string() }),
]);

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-ops:${user.id}`, 120, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many changes — try again shortly." }, { status: 429 });
  const { id } = await params;

  const contact = await prisma.contact.findFirst({ where: { id, userId: user.id }, select: { id: true, emailAddress: true } });
  if (!contact) return NextResponse.json({ ok: false, message: "Contact not found." }, { status: 404 });

  const parsed = opSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "That change isn't valid." }, { status: 400 });
  }
  const op = parsed.data;

  try {
    switch (op.op) {
      case "star": {
        await prisma.contact.update({ where: { id: contact.id }, data: { isStarred: op.value } });
        return NextResponse.json({ ok: true });
      }
      case "archive": {
        await prisma.contact.update({
          where: { id: contact.id },
          data: op.value ? { archivedAt: new Date() } : { archivedAt: null, mergedIntoId: null },
        });
        await writeAudit({ userId: user.id, action: op.value ? "contact.archive" : "contact.restore", targetType: "contact", targetId: contact.id });
        return NextResponse.json({ ok: true });
      }
      case "add-tag": {
        const tag = await prisma.contactTag.findFirst({ where: { id: op.tagId, userId: user.id }, select: { id: true } });
        if (!tag) return NextResponse.json({ ok: false, message: "Tag not found." }, { status: 404 });
        await prisma.contactTagAssignment.upsert({
          where: { contactId_tagId: { contactId: contact.id, tagId: tag.id } },
          create: { contactId: contact.id, tagId: tag.id },
          update: {},
        });
        return NextResponse.json({ ok: true });
      }
      case "remove-tag": {
        await prisma.contactTagAssignment.deleteMany({ where: { contactId: contact.id, tagId: op.tagId } });
        return NextResponse.json({ ok: true });
      }
      case "add-identity": {
        const value =
          op.identity.kind === "email"
            ? normalizeEmail(op.identity.value)
            : op.identity.kind === "phone"
              ? normalizePhone(op.identity.value)
              : op.identity.value.trim();
        if (!value) return NextResponse.json({ ok: false, message: "That value isn't valid." }, { status: 400 });
        const clash = await prisma.contactIdentity.findUnique({
          where: { userId_kind_value: { userId: user.id, kind: op.identity.kind, value } },
          select: { contactId: true },
        });
        if (clash && clash.contactId !== contact.id) {
          return NextResponse.json({ ok: false, code: "conflict", message: "That identity already belongs to another contact." }, { status: 409 });
        }
        await prisma.contactIdentity.upsert({
          where: { userId_kind_value: { userId: user.id, kind: op.identity.kind, value } },
          create: { userId: user.id, contactId: contact.id, kind: op.identity.kind, value, label: op.identity.label, source: "manual" },
          update: { contactId: contact.id, label: op.identity.label },
        });
        return NextResponse.json({ ok: true });
      }
      case "remove-identity": {
        const identity = await prisma.contactIdentity.findFirst({
          where: { id: op.identityId, userId: user.id },
          select: { id: true, isPrimary: true, kind: true, value: true },
        });
        if (!identity) return NextResponse.json({ ok: false, message: "Identity not found." }, { status: 404 });
        if (identity.isPrimary || identity.value === contact.emailAddress) {
          return NextResponse.json({ ok: false, message: "The primary email can't be removed — change the email field instead." }, { status: 400 });
        }
        await prisma.contactIdentity.delete({ where: { id: identity.id } });
        return NextResponse.json({ ok: true });
      }
      case "add-affiliation": {
        let organizationId = op.organizationId ?? null;
        if (!organizationId && op.organizationName) {
          const nameKey = labelKey(op.organizationName);
          const org = await prisma.contactOrganization.upsert({
            where: { userId_nameKey: { userId: user.id, nameKey } },
            create: { userId: user.id, name: op.organizationName, nameKey },
            update: {},
            select: { id: true },
          });
          organizationId = org.id;
        }
        if (!organizationId) return NextResponse.json({ ok: false, message: "Choose an organization." }, { status: 400 });
        const org = await prisma.contactOrganization.findFirst({ where: { id: organizationId, userId: user.id }, select: { id: true } });
        if (!org) return NextResponse.json({ ok: false, message: "Organization not found." }, { status: 404 });
        if (op.isPrimary) {
          await prisma.contactAffiliation.updateMany({ where: { contactId: contact.id }, data: { isPrimary: false } });
        }
        await prisma.contactAffiliation.upsert({
          where: { contactId_organizationId: { contactId: contact.id, organizationId: org.id } },
          create: {
            contactId: contact.id,
            organizationId: org.id,
            title: op.title,
            isPrimary: op.isPrimary,
            endDate: op.endDate ? new Date(op.endDate) : null,
          },
          update: { title: op.title, endDate: op.endDate ? new Date(op.endDate) : null },
        });
        return NextResponse.json({ ok: true });
      }
      case "remove-affiliation": {
        await prisma.contactAffiliation.deleteMany({ where: { id: op.affiliationId, contact: { id: contact.id, userId: user.id } } });
        return NextResponse.json({ ok: true });
      }
      case "set-primary-affiliation": {
        const affiliation = await prisma.contactAffiliation.findFirst({
          where: { id: op.affiliationId, contactId: contact.id },
          include: { organization: { select: { name: true } } },
        });
        if (!affiliation) return NextResponse.json({ ok: false, message: "Affiliation not found." }, { status: 404 });
        await prisma.contactAffiliation.updateMany({ where: { contactId: contact.id }, data: { isPrimary: false } });
        await prisma.contactAffiliation.update({ where: { id: affiliation.id }, data: { isPrimary: true, endDate: null } });
        await prisma.contact.update({ where: { id: contact.id }, data: { organization: affiliation.organization.name } });
        return NextResponse.json({ ok: true });
      }
      case "add-note": {
        await prisma.contactNote.create({
          data: { contactId: contact.id, authorId: user.id, body: op.note.body, visibility: op.note.visibility, pinned: op.note.pinned },
        });
        await writeAudit({ userId: user.id, action: "contact.note.create", targetType: "contact", targetId: contact.id, metadata: { visibility: op.note.visibility } });
        return NextResponse.json({ ok: true });
      }
      case "update-note": {
        const note = await prisma.contactNote.findFirst({ where: { id: op.noteId, contactId: contact.id }, select: { id: true, body: true } });
        if (!note) return NextResponse.json({ ok: false, message: "Note not found." }, { status: 404 });
        if (op.body !== undefined && op.body !== note.body) {
          // Preserve the prior body for version history.
          await prisma.contactNoteVersion.create({ data: { noteId: note.id, body: note.body } });
        }
        await prisma.contactNote.update({
          where: { id: note.id },
          data: {
            ...(op.body !== undefined ? { body: op.body } : {}),
            ...(op.visibility !== undefined ? { visibility: op.visibility } : {}),
            ...(op.pinned !== undefined ? { pinned: op.pinned } : {}),
          },
        });
        return NextResponse.json({ ok: true });
      }
      case "delete-note": {
        await prisma.contactNote.deleteMany({ where: { id: op.noteId, contactId: contact.id } });
        return NextResponse.json({ ok: true });
      }
      case "add-follow-up": {
        const result = await createContactFollowUp(user.id, contact.id, {
          title: op.title,
          detail: op.detail,
          dueAt: op.dueAt ?? null,
        });
        if (!result.ok) return NextResponse.json(result, { status: 400 });
        return NextResponse.json({ ok: true, followUpId: result.id });
      }
      case "complete-follow-up": {
        const followUp = await prisma.followUp.findFirst({
          where: { id: op.followUpId, userId: user.id, contactId: contact.id },
          select: { id: true },
        });
        if (!followUp) return NextResponse.json({ ok: false, message: "Follow-up not found." }, { status: 404 });
        await prisma.followUp.update({
          where: { id: followUp.id },
          data: { status: "done", completedAt: new Date(), completionNotes: op.completionNotes || null },
        });
        return NextResponse.json({ ok: true });
      }
      case "reopen-follow-up": {
        const followUp = await prisma.followUp.findFirst({
          where: { id: op.followUpId, userId: user.id, contactId: contact.id },
          select: { id: true } },
        );
        if (!followUp) return NextResponse.json({ ok: false, message: "Follow-up not found." }, { status: 404 });
        await prisma.followUp.update({
          where: { id: followUp.id },
          data: { status: "open", completedAt: null, completionNotes: null },
        });
        return NextResponse.json({ ok: true });
      }
    }
  } catch (error) {
    console.error("people op failed", error);
    return NextResponse.json({ ok: false, message: "The change couldn't be applied." }, { status: 500 });
  }
}
