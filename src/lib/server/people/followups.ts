import { prisma } from "@/lib/server/db";
import { writeAudit } from "@/lib/server/audit";

/**
 * People follow-ups (Phase 8, Parts 10 & 15).
 *
 * FollowUp is the single canonical record (Phase 2) — People adds the
 * contactId link and due-reminder notifications through the existing
 * Notification engine. No second task system, no second notification engine.
 */

export interface ContactFollowUpEntry {
  id: string;
  title: string;
  detail: string | null;
  dueAt: string | null;
  status: string;
  origin: string;
  contactId: string;
  contactName: string;
  avatarToken: string;
  overdue: boolean;
}

export async function listContactFollowUps(userId: string): Promise<{
  open: ContactFollowUpEntry[];
  completed: ContactFollowUpEntry[];
}> {
  const now = new Date();
  const rows = await prisma.followUp.findMany({
    where: { userId, contactId: { not: null }, status: { in: ["open", "snoozed", "done"] } },
    include: { contact: { select: { id: true, name: true, avatarToken: true } } },
    orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { updatedAt: "desc" }],
    take: 100,
  });
  const map = (f: (typeof rows)[number]): ContactFollowUpEntry => ({
    id: f.id,
    title: f.title,
    detail: f.detail,
    dueAt: f.dueAt?.toISOString() ?? null,
    status: f.status,
    origin: f.origin,
    contactId: f.contactId!,
    contactName: f.contact?.name ?? "",
    avatarToken: f.contact?.avatarToken ?? "brand",
    overdue: f.status === "open" && f.dueAt != null && f.dueAt < now,
  });
  return {
    open: rows.filter((f) => f.status !== "done").map(map),
    completed: rows.filter((f) => f.status === "done").map(map).slice(0, 20),
  };
}

export async function createContactFollowUp(
  userId: string,
  contactId: string,
  input: { title: string; detail?: string; dueAt?: string | null },
): Promise<{ ok: true; id: string } | { ok: false; code: string; message: string }> {
  const contact = await prisma.contact.findFirst({ where: { id: contactId, userId }, select: { id: true } });
  if (!contact) return { ok: false, code: "not-found", message: "Contact not found." };
  const created = await prisma.followUp.create({
    data: {
      userId,
      contactId,
      origin: "user",
      title: input.title,
      detail: input.detail || null,
      dueAt: input.dueAt ? new Date(input.dueAt) : null,
      status: "open",
    },
    select: { id: true },
  });
  await writeAudit({ userId, action: "followup.create", targetType: "follow-up", targetId: created.id, metadata: { contactId } });
  return { ok: true, id: created.id };
}

/**
 * Due follow-up reminders through the existing Notification engine.
 * Deduplicated per follow-up via FollowUp.reminderNotifiedAt — each due
 * follow-up notifies at most once. Called on People module loads (and safe to
 * call from Home later); it only ever inserts, never mutates the follow-up
 * itself beyond the marker.
 */
export async function deliverDueContactFollowUpNotifications(userId: string): Promise<number> {
  const now = new Date();
  const due = await prisma.followUp.findMany({
    where: {
      userId,
      contactId: { not: null },
      status: "open",
      dueAt: { lte: now },
      reminderNotifiedAt: null,
    },
    include: { contact: { select: { id: true, name: true } } },
    take: 20,
  });
  if (!due.length) return 0;

  const existingTitles = new Set(
    (
      await prisma.notification.findMany({
        where: { userId, kind: "follow-up", createdAt: { gte: new Date(now.getTime() - 86_400_000) } },
        select: { title: true },
        take: 200,
      })
    ).map((n) => n.title),
  );

  let delivered = 0;
  for (const followUp of due) {
    const title = `Follow-up due: ${followUp.title}`;
    if (existingTitles.has(title)) {
      // Already surfaced through another path — mark as notified, don't duplicate.
      await prisma.followUp.update({ where: { id: followUp.id }, data: { reminderNotifiedAt: now } });
      continue;
    }
    await prisma.notification.create({
      data: {
        userId,
        kind: "follow-up",
        title,
        body: followUp.contact?.name ? `With ${followUp.contact.name}` : undefined,
        href: followUp.contactId ? `/people/${followUp.contactId}?tab=commitments` : "/people?tab=follow-ups",
      },
    });
    await prisma.followUp.update({ where: { id: followUp.id }, data: { reminderNotifiedAt: now } });
    delivered += 1;
  }
  return delivered;
}
