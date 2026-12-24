import { notifyPeople } from "@/lib/server/settings/notices";
import type { Prisma } from "@prisma/client";
import { inQuietHours } from "@/lib/server/calendar/reminders";
import { prisma } from "@/lib/server/db";
import { createFollowUp, updateFollowUp } from "@/lib/server/inbox/operations";
import { fail, type FollowUpCreateInput, type FollowUpDirection, type Result } from "./model";

/**
 * Follow-ups about people. `FollowUp` is the one record Inbox, Home and
 * People share; writes go through the Inbox operations, and reminders
 * through the notifications every module uses.
 */

export interface FollowUpView {
  id: string;
  title: string;
  detail: string | null;
  dueAt: string | null;
  reminderAt: string | null;
  snoozedUntil: string | null;
  completedAt: string | null;
  /** "open" | "snoozed" | "done" */
  status: string;
  /** "user" | "confirmed" | "ai-suggested" */
  origin: string;
  direction: FollowUpDirection;
  overdue: boolean;
  contact: { id: string; name: string; avatarToken: string } | null;
  conversationId: string | null;
}

export const followUpInclude = { contact: { select: { id: true, name: true, avatarToken: true } } } satisfies Prisma.FollowUpInclude;

export function followUpView(row: Prisma.FollowUpGetPayload<{ include: typeof followUpInclude }>, now = new Date()): FollowUpView {
  const snoozed = row.status === "snoozed" && row.snoozedUntil !== null && row.snoozedUntil > now;
  const status = row.status === "done" ? "done" : snoozed ? "snoozed" : "open";
  return {
    id: row.id,
    title: row.title,
    detail: row.detail,
    dueAt: row.dueAt?.toISOString() ?? null,
    reminderAt: row.reminderAt?.toISOString() ?? null,
    snoozedUntil: snoozed ? row.snoozedUntil!.toISOString() : null,
    completedAt: row.completedAt?.toISOString() ?? null,
    status,
    origin: row.origin,
    direction: row.direction as FollowUpDirection,
    overdue: status === "open" && row.dueAt !== null && row.dueAt < now,
    contact: row.contact,
    conversationId: row.conversationId,
  };
}

/** Open first by due date, then what was done lately. */
export async function listFollowUps(userId: string, limit = 300): Promise<{ open: FollowUpView[]; done: FollowUpView[]; more: boolean }> {
  const person = { userId, contactId: { not: null } };
  const [open, done] = await Promise.all([
    prisma.followUp.findMany({
      where: { ...person, status: { in: ["open", "snoozed"] } },
      include: followUpInclude,
      orderBy: [{ dueAt: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }],
      take: limit + 1,
    }),
    prisma.followUp.findMany({ where: { ...person, status: "done" }, include: followUpInclude, orderBy: { completedAt: "desc" }, take: 30 }),
  ]);
  const now = new Date();
  return { open: open.slice(0, limit).map((row) => followUpView(row, now)), done: done.map((row) => followUpView(row, now)), more: open.length > limit };
}

export async function createContactFollowUp(userId: string, contactId: string, input: FollowUpCreateInput): Promise<Result> {
  if ((await prisma.contact.count({ where: { id: contactId, userId } })) === 0) return fail("not-found", "Contact not found.");
  const created = await createFollowUp(userId, {
    title: input.title,
    detail: input.detail,
    dueAt: input.dueAt ? new Date(input.dueAt) : null,
    reminderAt: input.reminderAt ? new Date(input.reminderAt) : null,
    direction: input.direction,
    contactId,
  });
  return created.ok ? { ok: true } : fail("invalid", created.message);
}
export { updateFollowUp };

/**
 * Notifies about follow-ups whose time has come: the end of a snooze, else
 * the chosen reminder, else the due time. The row is claimed in the same
 * transaction as the notification, so several tabs and the scheduler deliver
 * once. Quiet hours hold it back; the preference switches it off.
 */
export async function deliverDueFollowUps(userId?: string, now = new Date()): Promise<number> {
  const due = await prisma.followUp.findMany({
    where: {
      ...(userId ? { userId } : {}),
      origin: { not: "ai-suggested" },
      reminderNotifiedAt: null,
      OR: [
        { status: "snoozed", snoozedUntil: { lte: now } },
        { status: "open", reminderAt: { lte: now } },
        { status: "open", reminderAt: null, dueAt: { lte: now } },
      ],
    },
    include: { contact: { select: { id: true, name: true } }, user: { select: { schedulingPreference: true } } },
    orderBy: { dueAt: "asc" },
    take: userId ? 50 : 500,
  });
  let delivered = 0;
  for (const row of due) {
    const preference = row.user.schedulingPreference;
    if (preference && preference.followUpReminders && inQuietHours(preference, now)) continue;
    const sent = await prisma.$transaction(async (tx) => {
      const claimed = await tx.followUp.updateMany({
        where: { id: row.id, reminderNotifiedAt: null, status: row.status },
        data: { reminderNotifiedAt: now, ...(row.status === "snoozed" ? { status: "open", snoozedUntil: null } : {}) },
      });
      if (claimed.count !== 1 || preference?.followUpReminders === false) return false;
      await notifyPeople("followUps", [{
        userId: row.userId,
        kind: "follow-up",
        title: row.direction === "mine" ? `Follow up: ${row.title}` : `Still waiting: ${row.title}`,
        body: row.contact?.name ?? null,
        href: row.contact ? `/people/${row.contact.id}?tab=commitments` : row.conversationId ? `/inbox?c=${row.conversationId}` : "/inbox?view=follow-ups",
      }], tx, now);
      return true;
    });
    if (sent) delivered += 1;
  }
  return delivered;
}
