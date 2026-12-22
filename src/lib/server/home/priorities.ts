/**
 * Home priorities — a read-model over canonical commitment records.
 *
 * Sources (never duplicated, always linked back):
 *   • MeetingAction  — actions I own in meetings I can access (permission-
 *                      aware: internal actions only for my own meetings or
 *                      meetings where I am a member/host participant).
 *   • FollowUp       — my inbox follow-ups (confirmed, manual, and suggested).
 *   • Decision       — decisions pending my approval in meetings I host.
 *
 * Every item carries a canonical `key` (`sourceType:sourceId`) so the UI can
 * update the canonical record and dedupe across widgets.
 */

import { prisma } from "@/lib/server/db";
import { accessibleMeetingIds } from "@/lib/server/ai/memory/retrieval";
import { addDaysInZone, startOfDayInZone } from "@/lib/calendar/tz";

export type PrioritySource = "meeting-action" | "follow-up" | "approval";
export type PriorityCategory = "overdue" | "today" | "upcoming" | "waiting" | "completed";
export type PriorityLevel = "urgent" | "high" | "normal" | "low";

export interface PriorityItem {
  /** Canonical identity — `sourceType:sourceId`, stable across widgets. */
  key: string;
  sourceType: PrioritySource;
  sourceId: string;
  title: string;
  detail: string | null;
  /** Where the commitment came from (meeting title, "Inbox", …). */
  sourceLabel: string;
  meetingRecordId: string | null;
  conversationId: string | null;
  href: string;
  ownerName: string;
  dueAt: string | null;
  priority: PriorityLevel;
  status: string;
  /** Follow-up origin (confirmed / user / ai-suggested) when applicable. */
  origin: string | null;
  category: PriorityCategory;
  /** Server-computed authorization for the actions the UI may offer. */
  canComplete: boolean;
  canReschedule: boolean;
}

const OPEN_ACTION_STATUSES = ["proposed", "assigned", "accepted", "blocked"];
const COMPLETED_WINDOW_DAYS = 7;

function priorityLevel(value: string): PriorityLevel {
  return value === "urgent" || value === "high" || value === "normal" || value === "low"
    ? (value as PriorityLevel)
    : "normal";
}

/** Local-day boundaries in the user's timezone, as UTC instants. */
export function localDayBounds(timeZone: string, now = new Date()): { dayStart: Date; dayEnd: Date } {
  const dayStart = startOfDayInZone(now, timeZone);
  const dayEnd = addDaysInZone(dayStart, 1, timeZone);
  return { dayStart, dayEnd };
}

function categorize(input: {
  dueAt: Date | null;
  status: string;
  now: Date;
  dayStart: Date;
  dayEnd: Date;
}): PriorityCategory {
  if (input.status === "completed" || input.status === "done") return "completed";
  // Waiting = needs a decision or an unblock before work can proceed:
  // proposals to confirm, blocked items, snoozed follow-ups, suggestions.
  if (input.status === "proposed" || input.status === "blocked" || input.status === "snoozed") return "waiting";
  // Assigned actions are committed whether or not I accepted yet.
  if (!input.dueAt) return "upcoming";
  if (input.dueAt < input.dayStart) return "overdue";
  if (input.dueAt < input.dayEnd) return "today";
  return "upcoming";
}

export interface PrioritiesResult {
  items: PriorityItem[];
  counts: Record<PriorityCategory, number>;
}

export async function getPriorities(
  user: { id: string; email: string; name: string; timeZone?: string },
): Promise<PrioritiesResult> {
  const timeZone = user.timeZone ?? "UTC";
  const now = new Date();
  const { dayStart, dayEnd } = localDayBounds(timeZone, now);
  const completedSince = new Date(now.getTime() - COMPLETED_WINDOW_DAYS * 86_400_000);

  const scope = await accessibleMeetingIds({ id: user.id, email: user.email });
  const ownIdSet = new Set(scope.ownIds);
  const meetingIds = [...scope.ownIds, ...scope.foreign.keys()];
  // Internal-visibility actions are only visible in my own meetings (or where
  // I hold a member/host role) — mirror the workspace permission model.
  const internalVisibleIds = new Set([
    ...scope.ownIds,
    ...[...scope.foreign.values()].filter((f) => f.isMember || f.isHostRole).map((f) => f.meetingRecordId),
  ]);

  const [actions, meetings, followUps, pendingDecisions] = await Promise.all([
    prisma.meetingAction.findMany({
      where: {
        AND: [
          { meetingRecordId: { in: meetingIds } },
          { OR: [{ ownerId: user.id }, { ownerName: user.name }] },
          {
            OR: [
              { status: { in: OPEN_ACTION_STATUSES } },
              { status: "completed", completedAt: { gte: completedSince } },
            ],
          },
        ],
      },
      include: { meetingRecord: { select: { id: true, title: true } } },
      orderBy: [{ dueAt: "asc" }, { updatedAt: "desc" }],
      take: 80,
    }),
    prisma.meetingRecord.findMany({
      where: { id: { in: meetingIds } },
      select: { id: true, title: true },
      take: 300,
    }),
    prisma.followUp.findMany({
      where: {
        userId: user.id,
        OR: [
          { status: { in: ["open", "snoozed"] } },
          { status: "done", completedAt: { gte: completedSince } },
        ],
      },
      orderBy: [{ dueAt: "asc" }, { updatedAt: "desc" }],
      take: 80,
    }),
    prisma.meetingDecision.findMany({
      where: {
        meetingRecordId: { in: scope.ownIds },
        status: "pending-approval",
      },
      include: { meetingRecord: { select: { id: true, title: true } } },
      orderBy: { updatedAt: "desc" },
      take: 20,
    }),
  ]);

  const meetingTitle = new Map(meetings.map((m) => [m.id, m.title]));
  const items: PriorityItem[] = [];
  const seen = new Set<string>();

  for (const action of actions) {
    const internalVisible = internalVisibleIds.has(action.meetingRecordId);
    if (action.visibility === "internal" && !internalVisible) continue;
    const key = `meeting-action:${action.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const category = categorize({ dueAt: action.dueAt, status: action.status, now, dayStart, dayEnd });
    items.push({
      key,
      sourceType: "meeting-action",
      sourceId: action.id,
      title: action.title,
      detail: action.description || null,
      sourceLabel: meetingTitle.get(action.meetingRecordId) ?? "Meeting",
      meetingRecordId: action.meetingRecordId,
      conversationId: null,
      href: `/meetings/${action.meetingRecordId}?tab=actions`,
      ownerName: action.ownerName || "Unassigned",
      dueAt: action.dueAt?.toISOString() ?? null,
      priority: priorityLevel(action.priority),
      status: action.status,
      origin: null,
      category,
      canComplete: action.status === "accepted" || action.status === "assigned" || action.status === "proposed",
      canReschedule: ownIdSet.has(action.meetingRecordId) || action.ownerId === user.id,
    });
  }

  for (const followUp of followUps) {
    const key = `follow-up:${followUp.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const status =
      followUp.status === "snoozed" && followUp.snoozedUntil && followUp.snoozedUntil <= now
        ? "open"
        : followUp.status;
    const category =
      followUp.origin === "ai-suggested"
        ? followUp.status === "done"
          ? "completed"
          : "waiting"
        : categorize({ dueAt: followUp.dueAt, status, now, dayStart, dayEnd });
    items.push({
      key,
      sourceType: "follow-up",
      sourceId: followUp.id,
      title: followUp.title,
      detail: followUp.detail,
      sourceLabel: followUp.conversationId ? "Inbox follow-up" : "Personal follow-up",
      meetingRecordId: null,
      conversationId: followUp.conversationId,
      href: followUp.conversationId ? `/inbox?conversation=${followUp.conversationId}` : "/inbox?view=follow-ups",
      ownerName: "You",
      dueAt: followUp.dueAt?.toISOString() ?? null,
      priority: "normal",
      status,
      origin: followUp.origin,
      category,
      canComplete: status !== "done" && status !== "dismissed",
      canReschedule: true,
    });
  }

  for (const decision of pendingDecisions) {
    const key = `approval:${decision.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({
      key,
      sourceType: "approval",
      sourceId: decision.id,
      title: `Approval: ${decision.title}`,
      detail: decision.description || null,
      sourceLabel: decision.meetingRecord.title,
      meetingRecordId: decision.meetingRecordId,
      conversationId: null,
      href: `/meetings/${decision.meetingRecordId}?tab=decisions`,
      ownerName: decision.proposedByName || "—",
      dueAt: null,
      priority: "high",
      status: "pending-approval",
      origin: null,
      category: "waiting",
      canComplete: false,
      canReschedule: false,
    });
  }

  const counts: Record<PriorityCategory, number> = {
    overdue: 0,
    today: 0,
    upcoming: 0,
    waiting: 0,
    completed: 0,
  };
  for (const item of items) counts[item.category] += 1;

  const order: Record<PriorityCategory, number> = { overdue: 0, today: 1, waiting: 2, upcoming: 3, completed: 4 };
  const levelOrder: Record<PriorityLevel, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
  items.sort((a, b) => {
    if (order[a.category] !== order[b.category]) return order[a.category] - order[b.category];
    if (a.dueAt && b.dueAt && a.dueAt !== b.dueAt) return a.dueAt < b.dueAt ? -1 : 1;
    if (a.dueAt && !b.dueAt) return -1;
    if (!a.dueAt && b.dueAt) return 1;
    return levelOrder[a.priority] - levelOrder[b.priority];
  });

  return { items, counts };
}
