import { NextResponse } from "next/server";
import { prisma } from "@/lib/server/db";
import { getSessionUser } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { writeAudit } from "@/lib/server/audit";
import { listDirectory } from "@/lib/server/people/directory";
import {
  contactCreateSchema,
  normalizeEmail,
  CONTACT_SORTS,
  labelKey,
} from "@/lib/server/people/model";

/**
 * People directory API. GET searches/filters/sorts the user's own contacts
 * (never other users'); POST creates a contact manually.
 */

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-list:${user.id}`, 120, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many requests." }, { status: 429 });

  const url = new URL(request.url);
  const sortParam = url.searchParams.get("sort");
  const contacts = await listDirectory(user.id, {
    q: url.searchParams.get("q"),
    organizationId: url.searchParams.get("org"),
    tagId: url.searchParams.get("tag"),
    starred: url.searchParams.get("starred") === "1",
    archived: url.searchParams.get("archived") === "1",
    sort: CONTACT_SORTS.find((s) => s === sortParam) ?? "recent",
    take: Number.parseInt(url.searchParams.get("take") ?? "60", 10) || 60,
  });
  return NextResponse.json({ ok: true, contacts });
}

export async function POST(request: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, message: "Sign in." }, { status: 401 });
  const limit = rateLimit(`people-write:${user.id}`, 40, 60_000);
  if (!limit.allowed) return NextResponse.json({ ok: false, message: "Too many changes — try again shortly." }, { status: 429 });

  const parsed = contactCreateSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, message: parsed.error.issues[0]?.message ?? "Invalid contact." }, { status: 400 });
  }
  const input = parsed.data;
  const email = normalizeEmail(input.emailAddress);

  const existing = await prisma.contact.findUnique({
    where: { userId_emailAddress: { userId: user.id, emailAddress: email } },
    select: { id: true, archivedAt: true },
  });
  if (existing) {
    return NextResponse.json(
      {
        ok: false,
        code: "conflict",
        message: existing.archivedAt
          ? "An archived contact with this email exists — restore it from the Archived filter instead."
          : "A contact with this email already exists.",
        contactId: existing.id,
      },
      { status: 409 },
    );
  }

  // Resolve the organization affiliation (explicit org id or a name).
  let organizationId = input.organizationId ?? null;
  if (!organizationId && input.organization) {
    const nameKey = labelKey(input.organization);
    const org = await prisma.contactOrganization.upsert({
      where: { userId_nameKey: { userId: user.id, nameKey } },
      create: { userId: user.id, name: input.organization, nameKey },
      update: {},
      select: { id: true },
    });
    organizationId = org.id;
  }

  const contact = await prisma.contact.create({
    data: {
      userId: user.id,
      emailAddress: email,
      name: input.name,
      title: input.title || null,
      organization: input.organization || null,
      phone: input.phone || null,
      location: input.location || null,
      avatarToken: input.avatarToken,
      notes: input.notes || null,
      source: "manual",
    },
    select: { id: true },
  });
  await prisma.contactIdentity.create({
    data: { userId: user.id, contactId: contact.id, kind: "email", value: email, source: "manual", isPrimary: true },
  });
  if (organizationId) {
    await prisma.contactAffiliation.create({
      data: { contactId: contact.id, organizationId, title: input.affiliationTitle || input.title || "" , isPrimary: true },
    });
  }
  for (const tagId of input.tagIds ?? []) {
    const tag = await prisma.contactTag.findFirst({ where: { id: tagId, userId: user.id }, select: { id: true } });
    if (tag) {
      await prisma.contactTagAssignment.upsert({
        where: { contactId_tagId: { contactId: contact.id, tagId: tag.id } },
        create: { contactId: contact.id, tagId: tag.id },
        update: {},
      });
    }
  }

  await writeAudit({ userId: user.id, action: "contact.create", targetType: "contact", targetId: contact.id });
  return NextResponse.json({ ok: true, contactId: contact.id });
}
