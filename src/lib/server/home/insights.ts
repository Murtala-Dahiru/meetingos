import type { Insight, InsightsPart } from "@/lib/home/model";
import { orderInsights } from "@/lib/home/model";
import { findConflicts } from "@/lib/server/calendar/queries";
import { prisma } from "@/lib/server/db";
import { organizedMeetingsWhere } from "@/lib/server/tenant";
import { DAY, type HomeContext, keyOf, readableActions } from "./context";

/**
 * Things worth knowing that no single module says out loud. Each one is a fact
 * found by a query, with the record it comes from; no model is asked. The only
 * AI in here are the follow-ups it suggested earlier, and those say so.
 */
export async function loadInsights(context: HomeContext): Promise<InsightsPart> {
  const { viewer, now } = context;
  const [day, events, views, next, commitments, visible] = await Promise.all([context.day(), context.events(), context.views(), context.next(), context.commitments(), context.meetingsWhere()]);
  const soon = events.filter((event) => !event.isAllDay && !event.over && event.startUtc < day.after.toISOString() && event.startUtc > now.toISOString());
  const recordIds = [...new Set(soon.flatMap((event) => event.meetingRecordId ?? []))];

  const [earlier, late] = await Promise.all([
    recordIds.length === 0
      ? []
      : prisma.meetingAction.findMany({
          where: {
            status: { in: ["assigned", "accepted", "blocked"] },
            AND: [readableActions(viewer.id)],
            meetingRecord: { AND: [visible, { id: { notIn: recordIds }, series: { meetings: { some: { id: { in: recordIds } } } } }] },
          },
          select: { id: true, title: true, meetingRecordId: true, meetingRecord: { select: { seriesId: true, series: { select: { meetings: { where: { id: { in: recordIds } }, select: { id: true } } } } } } },
          orderBy: { createdAt: "desc" },
          take: 60,
        }),
    prisma.meetingAction.findMany({
      where: { status: { in: ["assigned", "accepted", "blocked"] }, dueAt: { lt: day.start, gte: new Date(day.start.getTime() - 60 * DAY) }, ownerId: { not: null }, NOT: { ownerId: viewer.id }, meetingRecord: organizedMeetingsWhere(viewer.id) },
      select: { id: true, title: true, ownerName: true, dueAt: true, meetingRecordId: true, meetingRecord: { select: { title: true } } },
      orderBy: { dueAt: "asc" },
      take: 3,
    }),
  ]);

  const insights: Insight[] = [];
  const overById = new Set(events.filter((event) => event.over).map((event) => event.key));
  const window = views.filter((view) => view.endUtc > now.toISOString() && view.startUtc < day.after.toISOString() && !overById.has(keyOf(view)));
  for (const pair of findConflicts(window).slice(0, 3)) {
    const target = events.find((event) => event.key === keyOf(pair.b));
    insights.push({
      key: `conflict:${pair.a.id}:${pair.b.id}:${pair.overlapStartUtc}`,
      kind: "conflict",
      title: `${pair.a.title} and ${pair.b.title} overlap`,
      detail: "You said yes to both.",
      at: pair.overlapStartUtc,
      href: target?.href ?? "/calendar",
      action: "Look at it",
      followUpKey: null,
    });
  }

  for (const event of soon) {
    const open = earlier.filter((action) => action.meetingRecord.series?.meetings.some((meeting) => meeting.id === event.meetingRecordId));
    if (open.length === 0 || insights.some((item) => item.key === `carry-over:${event.meetingRecordId}`)) continue;
    insights.push({
      key: `carry-over:${event.meetingRecordId}`,
      kind: "carry-over",
      title: `${open.length} open ${open.length === 1 ? "action" : "actions"} from earlier meetings of ${event.title}`,
      detail: open[0]!.title,
      at: event.startUtc,
      href: `/meetings/${open[0]!.meetingRecordId}?tab=actions`,
      action: open.length === 1 ? "Open the action" : "Open the latest",
      followUpKey: null,
    });
  }

  for (const action of late) {
    insights.push({
      key: `late:${action.id}`,
      kind: "late",
      title: `${action.ownerName || "Somebody"} is late with ${action.title}`,
      detail: action.meetingRecord.title,
      at: action.dueAt!.toISOString(),
      href: `/meetings/${action.meetingRecordId}?tab=actions`,
      action: "Open the action",
      followUpKey: null,
    });
  }

  const owed = commitments.filter((item) => item.group === "others" && item.status === "open" && item.dueAt !== null && item.dueAt < day.start.toISOString());
  for (const item of owed.slice(0, 2)) {
    insights.push({ key: `owed:${item.key}`, kind: "owed", title: `Still waiting: ${item.title}`, detail: item.from, at: item.dueAt, href: item.href, action: "Open it", followUpKey: null });
  }

  const bare = soon.filter((event) => event.isOwner && event.others > 0 && event.meetingRecordId !== null && event.key !== next?.key && !event.tentative && views.find((view) => keyOf(view) === event.key)?.agenda.length === 0);
  for (const event of bare.slice(0, 2)) {
    insights.push({ key: `agenda:${event.key}`, kind: "agenda", title: `${event.title} has no agenda yet`, detail: event.others === 1 ? "1 other person is coming." : `${event.others} other people are invited.`, at: event.startUtc, href: `/meetings/${event.meetingRecordId}`, action: "Add one", followUpKey: null });
  }

  for (const item of commitments.filter((commitment) => commitment.suggested && commitment.source === "follow-up").slice(0, 2)) {
    insights.push({ key: `suggestion:${item.key}`, kind: "suggestion", title: item.title, detail: item.from, at: item.dueAt, href: item.href, action: "Open the conversation", followUpKey: item.key });
  }
  return { items: orderInsights(insights) };
}
