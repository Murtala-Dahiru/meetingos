import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { writeAudit } from "@/lib/server/audit";
import { getContactProfile } from "@/lib/server/people/profile";
import { contactUpdateSchema, normalizeEmail } from "@/lib/server/people/model";

/**
 * One contact: GET the full profile aggregate, PATCH profile fields, DELETE
 * permanently (archive is the recommended path — PATCH via ops).
 */

async function resolveContact(userId: string, contactId: string) {
  return prisma.contact.findFirst({ where: { id: contactId, userId }, select: { id: true } });
}

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const { id } = await params;
  const profile = await getContactProfile(user, id);
  if (!profile) return NextResponse.json({ ok: false, message: "Contact not found." }, { status: 404 });
  return NextResponse.json({ ok: true, profile });
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-write:${user.id}`, 40, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });
  const { id } = await params;
  const contact = await resolveContact(user.id, id);
  if (!contact) return NextResponse.json({ ok: false, message: "Contact not found." }, { status: 404 });

  const parsed = contactUpdateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid update." }, { status: 400 });
  }
  const input = parsed.data;

  // Changing the primary email keeps the old address as an identity — history
  // stays linked, the new address becomes canonical.
  if (input.emailAddress !== undefined && input.emailAddress !== "") {
    const email = normalizeEmail(input.emailAddress);
    const clash = await prisma.contact.findFirst({
      where: { userId: user.id, emailAddress: email, id: { not: contact.id } },
      select: { id: true },
    });
    if (clash) return NextResponse.json({ ok: false, code: "conflict", message: "Another contact already uses that email." }, { status: 409 });
    const current = await prisma.contact.findUnique({ where: { id: contact.id }, select: { emailAddress: true } });
    if (current && current.emailAddress !== email) {
      // Preserve the old address as a non-primary identity.
      await prisma.contactIdentity.upsert({
        where: { userId_kind_value: { userId: user.id, kind: "email", value: current.emailAddress } },
        create: { userId: user.id, contactId: contact.id, kind: "email", value: current.emailAddress, source: "manual" },
        update: { contactId: contact.id, isPrimary: false },
      });
      await prisma.contactIdentity.upsert({
        where: { userId_kind_value: { userId: user.id, kind: "email", value: email } },
        create: { userId: user.id, contactId: contact.id, kind: "email", value: email, source: "manual", isPrimary: true },
        update: { contactId: contact.id, isPrimary: true },
      });
    }
    await prisma.contact.update({ where: { id: contact.id }, data: { emailAddress: email } });
  }

  await prisma.contact.update({
    where: { id: contact.id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.title !== undefined ? { title: input.title || null } : {}),
      ...(input.organization !== undefined ? { organization: input.organization || null } : {}),
      ...(input.phone !== undefined ? { phone: input.phone || null } : {}),
      ...(input.location !== undefined ? { location: input.location || null } : {}),
      ...(input.avatarToken !== undefined ? { avatarToken: input.avatarToken } : {}),
      ...(input.notes !== undefined ? { notes: input.notes || null } : {}),
      ...(input.isStarred !== undefined ? { isStarred: input.isStarred } : {}),
    },
  });

  await writeAudit({ userId: user.id, action: "contact.update", targetType: "contact", targetId: contact.id });
  return NextResponse.json({ ok: true });
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const { id } = await params;
  const contact = await resolveContact(user.id, id);
  if (!contact) return NextResponse.json({ ok: false, message: "Contact not found." }, { status: 404 });
  await prisma.contact.delete({ where: { id: contact.id } });
  await writeAudit({ userId: user.id, action: "contact.delete", targetType: "contact", targetId: contact.id });
  return NextResponse.json({ ok: true });
}
