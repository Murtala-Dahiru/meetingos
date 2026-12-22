/**
 * Home attention queue — items that are waiting on a response or decision,
 * plus deadline escalations. A read-model over canonical records (same keys
 * as the priorities service), so nothing is duplicated and every row links
 * back to its source.
 *
 * Ranking is deterministic: explicit requests (approvals, invitations,
 * priority messages) rank by kind, then deadline severity, then priority
 * level. No invented urgency — items without a signal keep a stable order.
 */

import { prisma } from "@/lib/server/db";
import { accessibleMeetingIds } from "@/lib/server/ai/memory/retrieval";
import { PRIORITY_THRESHOLD } from "@/lib/inbox/model";
import { localDayBounds } from "@/lib/server/home/priorities";
import type { PriorityItem } from "@/lib/server/home/priorities";

export type AttentionKind =
  | "message"
  | "invitation"
  | "approval"
  | "action"
  | "follow-up"
  | "notification";

export interface AttentionItem {
  /** Canonical identity — matches the priorities key for shared records. */
  key: string;
  kind: AttentionKind;
  title: string;
  detail: string | null;
  sourceLabel: string;
  href: string;
  dueAt: string | null;
  /** What the user can do about it right now. */
  actionLabel: string;
}

const KIND_WEIGHT: Record<AttentionKind, number> = {
  approval: 80,
  invitation: 70,
  message: 60,
  action: 50,
  "follow-up": 40,
  notification: 20,
};

const LEVEL_BONUS: Record<string, number> = { urgent: 15, high: 10, normal: 5, low: 0 };

function score(item: AttentionItem, priority: string, dayStart: Date, dayEnd: Date): number {
  let value = KIND_WEIGHT[item.kind] + (LEVEL_BONUS[priority] ?? 0);
  if (item.dueAt) {
    const due = new Date(item.dueAt);
    if (due < dayStart) {
      value += 100 + Math.min(100, Math.floor((dayStart.getTime() - due.getTime()) / 86_400_000) * 10);
    } else if (due < dayEnd) {
      value += 25; // due today
    }
  }
  // Newer unread material edges ahead within the same kind.
  return value;
}

export async function getAttentionQueue(
  user: { id: string; email: string; name: string; timeZone?: string },
  priorities: PriorityItem[],
): Promise<AttentionItem[]> {
  const timeZone = user.timeZone ?? "UTC";
  const now = new Date();
  const { dayStart, dayEnd } = localDayBounds(timeZone, now);
  const levelByKey = new Map(priorities.map((p) => [p.key, p.priority] as const));

  const scope = await accessibleMeetingIds({ id: user.id, email: user.email });

  const [conversations, invitations, pendingDecisions, recentNotifications] = await Promise.all([
    prisma.conversation.findMany({
      where: { userId: user.id, folder: "inbox" },
      include: {
        inboxStates: { where: { userId: user.id }, select: { isRead: true, archivedAt: true } },
        prioritySignals: { select: { weight: true } },
      },
      orderBy: { lastMessageAt: "desc" },
      take: 40,
    }),
    prisma.eventParticipant.findMany({
      where: {
        emailAddress: user.email,
        rsvp: "pending",
        event: { deletedAt: null, status: "confirmed", startUtc: { gte: now }, ownerUserId: { not: user.id } },
      },
      include: { event: { include: { participants: true } } },
      orderBy: { event: { startUtc: "asc" } },
      take: 5,
    }),
    prisma.meetingDecision.findMany({
      where: { meetingRecordId: { in: scope.ownIds }, status: "pending-approval" },
      include: { meetingRecord: { select: { title: true } } },
      take: 10,
    }),
    prisma.notification.findMany({
      where: { userId: user.id, readAt: null, createdAt: { gte: new Date(now.getTime() - 48 * 3_600_000) } },
      orderBy: { createdAt: "desc" },
      take: 8,
    }),
  ]);

  const items: AttentionItem[] = [];
  const seen = new Set<string>();
  const push = (item: AttentionItem, priorityLevel = "normal") => {
    if (seen.has(item.key)) return;
    seen.add(item.key);
    if (priorityLevel !== "normal") levelByKey.set(item.key, priorityLevel as PriorityItem["priority"]);
    items.push(item);
  };

  // Approvals first in kind weight — they block other people.
  for (const decision of pendingDecisions) {
    push({
      key: `approval:${decision.id}`,
      kind: "approval",
      title: decision.title,
      detail: decision.description || null,
      sourceLabel: decision.meetingRecord.title,
      href: `/meetings/${decision.meetingRecordId}?tab=decisions`,
      dueAt: null,
      actionLabel: "Approve",
    }, "high");
  }

  for (const participant of invitations) {
    const organizer = participant.event.participants.find((p) => p.role === "organizer")?.name ?? "Your host";
    push({
      key: `invitation:${participant.eventId}`,
      kind: "invitation",
      title: participant.event.title,
      detail: `${organizer} invited you`,
      sourceLabel: "Calendar invitation",
      href: `/calendar?event=${participant.eventId}`,
      dueAt: participant.event.startUtc.toISOString(),
      actionLabel: "Respond",
    });
  }

  for (const conversation of conversations) {
    const state = conversation.inboxStates[0];
    if (!state || state.archivedAt || state.isRead) continue;
    const weight = conversation.prioritySignals.reduce((total, signal) => total + signal.weight, 0);
    if (weight < PRIORITY_THRESHOLD) continue;
    push({
      key: `conversation:${conversation.id}`,
      kind: "message",
      title: conversation.subject || "(no subject)",
      detail: conversation.snippet || `From ${conversation.senderName}`,
      sourceLabel: conversation.senderName,
      href: `/inbox?conversation=${conversation.id}`,
      dueAt: conversation.lastMessageAt.toISOString(),
      actionLabel: "Reply",
    });
  }

  // Deadline escalations from the canonical priority list: unaccepted
  // assignments, overdue commitments, and items due today. The priority list
  // already applied the permission/visibility filters.
  for (const item of priorities) {
    if (item.category === "completed") continue;
    if (item.sourceType === "approval") continue; // already pushed above
    if (item.sourceType === "meeting-action" && (item.status === "proposed" || item.status === "assigned")) {
      push({
        key: item.key,
        kind: "action",
        title: item.title,
        detail: item.sourceLabel,
        sourceLabel: "Assigned to you",
        href: item.href,
        dueAt: item.dueAt,
        actionLabel: "Accept",
      }, item.priority);
      continue;
    }
    if (item.category === "overdue" || item.category === "today") {
      push({
        key: item.key,
        kind: item.sourceType === "follow-up" ? "follow-up" : "action",
        title: item.title,
        detail: item.sourceLabel,
        sourceLabel: item.category === "overdue" ? "Overdue" : "Due today",
        href: item.href,
        dueAt: item.dueAt,
        actionLabel: item.category === "overdue" ? "Review" : "Open",
      }, item.priority);
    }
  }

  for (const notification of recentNotifications) {
    if (!notification.href) continue;
    push({
      key: `notification:${notification.id}`,
      kind: "notification",
      title: notification.title,
      detail: notification.body,
      sourceLabel: "Notification",
      href: notification.href,
      dueAt: null,
      actionLabel: "View",
    });
  }

  return items
    .map((item) => ({
      item,
      rank: score(item, levelByKey.get(item.key) ?? "normal", dayStart, dayEnd),
    }))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 12)
    .map((entry) => entry.item);
}
