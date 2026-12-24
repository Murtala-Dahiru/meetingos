import type { Prisma } from "@prisma/client";
import { inQuietHours } from "@/lib/server/calendar/reminders";
import { deliverPush, pushConfigured } from "@/lib/server/communicate/push";
import { later, publish } from "@/lib/server/communicate/events";
import { randomKey } from "@/lib/server/crypto";
import { prisma } from "@/lib/server/db";
import { mailServiceReady, sendServiceMail } from "@/lib/server/mail/service";
import { readNotices, type NoticeCategory } from "@/lib/settings/model";
import { noTable } from "./preferences";

/**
 * Entries of the notification list that people may switch off, by category.
 * Each person's choice is asked here, so a sender can't forget it. What has to
 * arrive (security, failed sending, broken connections) doesn't come this way.
 */

type Entry = Prisma.NotificationCreateManyInput;
type Db = Prisma.TransactionClient;

/** Creates the entries people want. Pass the transaction the news belongs to, if there is one. */
export async function notifyPeople(category: NoticeCategory, entries: Entry[], tx?: Db, now = new Date()): Promise<number> {
  if (entries.length === 0) return 0;
  const db = tx ?? prisma;
  const ids = [...new Set(entries.map((entry) => entry.userId))];
  const rows = await db.accountPreference.findMany({ where: { userId: { in: ids } }, select: { userId: true, notificationsJson: true } }).catch((error) => {
    // Inside a transaction the failed question has ended it anyway.
    if (noTable(error) && !tx) return [];
    throw error;
  });
  const choices = new Map(rows.map((row) => [row.userId, readNotices(row.notificationsJson)[category]]));
  const wanted = entries.filter((entry) => choices.get(entry.userId)?.app !== false);
  if (wanted.length === 0) return 0;
  const made = await db.notification.createManyAndReturn({ data: wanted, skipDuplicates: true, select: { id: true, userId: true } });
  if (pushConfigured()) {
    const reach = await reachable(db, made.filter((row) => choices.get(row.userId)?.push !== false).map((row) => row.userId), now);
    const push = made.filter((row) => reach.has(row.userId));
    // Rows wait in the outbox; the scheduler sends what a request didn't get to.
    if (push.length > 0) await db.notificationDelivery.createMany({ data: push.map((row) => ({ notificationId: row.id })) });
    if (push.length > 0 && !tx) later(async () => void (await deliverPush()));
  }
  if (!tx && made.length > 0) publish([...new Set(made.map((row) => row.userId))], { k: "notify" });
  return made.length;
}

/** Whoever has a device for it and doesn't want quiet now. */
async function reachable(db: Db, userIds: string[], now: Date): Promise<Set<string>> {
  if (userIds.length === 0) return new Set();
  const people = await db.user.findMany({ where: { id: { in: userIds }, pushSubscriptions: { some: {} } }, select: { id: true, chatProfile: true, schedulingPreference: true } });
  return new Set(
    people
      .filter(({ chatProfile, schedulingPreference }) => {
        if (chatProfile?.availability === "dnd" && (!chatProfile.availabilityUntil || chatProfile.availabilityUntil > now)) return false;
        return !(schedulingPreference && inQuietHours(schedulingPreference, now));
      })
      .map((person) => person.id),
  );
}

/** Something happened to the account itself. Nobody can switch these off. Mailed as well, because whoever took over an account also sees its notifications. */
export async function securityNotice(userId: string, title: string, body: string): Promise<void> {
  await prisma.notification
    .create({ data: { userId, kind: "security", title, body, href: "/settings/security" } })
    .then(() => publish([userId], { k: "notify" }))
    .catch((error) => console.error("[security] notice", error instanceof Error ? error.message : error));
  if (!mailServiceReady()) return;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } }).catch(() => null);
  if (!user) return;
  await sendServiceMail({ to: user.email, subject: `${title} (MeetingOS)`, key: `security-${randomKey(16)}`, fromName: "MeetingOS", lines: [`${title}.`, "", body, "", "This message is about the security of your account, so it can't be switched off."] });
}
