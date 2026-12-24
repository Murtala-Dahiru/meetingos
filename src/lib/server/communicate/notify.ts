import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { inQuietHours } from "@/lib/server/calendar/reminders";
import { prisma } from "@/lib/server/db";
import { later, publish } from "./events";
import { deliverPush, pushConfigured } from "./push";

/**
 * Communicate's entries in the one notification list MeetingOS has.
 *
 * A subject has one row per person (`dedupeKey`): ten messages from the same
 * colleague are one entry that moves up, and a retry changes nothing.
 * Reading the source settles the entry, deleting it takes the text away.
 */

export type NoticeKind = "message" | "mention" | "thread" | "call" | "invitation" | "announcement";

export interface Notice {
  userId: string;
  kind: NoticeKind;
  title: string;
  body: string;
  href: string;
  dedupeKey: string;
  sourceId: string;
  sourceItemId?: string | null;
}

export async function notify(notices: Notice[]): Promise<void> {
  if (notices.length === 0) return;
  const now = new Date();
  const values = notices.map(
    (notice) => Prisma.sql`(${randomUUID()}, ${notice.userId}, ${notice.kind}, ${notice.title.slice(0, 200)}, ${notice.body.slice(0, 300)}, ${notice.href}, ${notice.dedupeKey}, ${notice.sourceId}, ${notice.sourceItemId ?? null}, ${now})`,
  );
  const rows = await prisma.$queryRaw<{ id: string; userId: string }[]>`
    INSERT INTO "Notification" ("id", "userId", "kind", "title", "body", "href", "dedupeKey", "sourceId", "sourceItemId", "createdAt")
    VALUES ${Prisma.join(values)}
    ON CONFLICT ("userId", "dedupeKey") DO UPDATE SET
      "kind" = EXCLUDED."kind", "title" = EXCLUDED."title", "body" = EXCLUDED."body", "href" = EXCLUDED."href",
      "sourceItemId" = EXCLUDED."sourceItemId", "createdAt" = EXCLUDED."createdAt", "readAt" = NULL
    RETURNING "id", "userId"`;
  publish(rows.map((row) => row.userId), { k: "notify" });
  if (pushConfigured()) later(() => queuePush(rows, notices));
}

/** Push only reaches people who want to be reached now. */
async function queuePush(rows: { id: string; userId: string }[], notices: Notice[]): Promise<void> {
  const now = new Date();
  const people = await prisma.user.findMany({
    where: { id: { in: rows.map((row) => row.userId) }, pushSubscriptions: { some: {} } },
    select: { id: true, chatProfile: true, schedulingPreference: true },
  });
  const wanted = people.filter((person) => {
    const profile = person.chatProfile;
    const call = notices.find((notice) => notice.userId === person.id)?.kind === "call";
    if (profile?.availability === "dnd" && (!profile.availabilityUntil || profile.availabilityUntil > now)) return false;
    // Somebody looking at MeetingOS already sees it there.
    if (!call && profile?.lastActiveAt && now.getTime() - profile.lastActiveAt.getTime() < 60_000) return false;
    return !(person.schedulingPreference && inQuietHours(person.schedulingPreference, now));
  });
  const ids = rows.filter((row) => wanted.some((person) => person.id === row.userId)).map((row) => row.id);
  if (ids.length === 0) return;
  await prisma.notificationDelivery.createMany({ data: ids.map((notificationId) => ({ notificationId })) });
  await deliverPush();
}

/** The person has seen the source. */
export async function settleNotices(userId: string, where: { sourceId: string; sourceItemId?: string; kinds?: NoticeKind[] }): Promise<void> {
  const { count } = await prisma.notification.updateMany({
    where: { userId, readAt: null, sourceId: where.sourceId, ...(where.sourceItemId ? { sourceItemId: where.sourceItemId } : {}), ...(where.kinds ? { kind: { in: where.kinds } } : {}) },
    data: { readAt: new Date() },
  });
  if (count > 0) publish([userId], { k: "notify" });
}

/** A deleted message must not live on in somebody's notification list. */
export async function withdrawNotices(messageIds: string[]): Promise<void> {
  if (messageIds.length > 0) await prisma.notification.deleteMany({ where: { sourceItemId: { in: messageIds }, kind: { in: ["message", "mention", "thread", "announcement"] } } });
}

/** Access ended: nothing about the conversation stays in the list. */
export async function dropNoticesOf(userIds: string[], conversationIds: string[]): Promise<void> {
  if (userIds.length > 0 && conversationIds.length > 0) await prisma.notification.deleteMany({ where: { userId: { in: userIds }, sourceId: { in: conversationIds } } });
}
