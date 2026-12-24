import { Prisma } from "@prisma/client";
import { eventHref } from "@/lib/calendar/model";
import { visibleEventsWhere } from "@/lib/server/calendar/queries";
import { expandRows, rangeWhere } from "@/lib/server/calendar/occurrences";
import { readableSql } from "@/lib/server/communicate/access";
import { prisma } from "@/lib/server/db";
import { htmlToPlainText } from "@/lib/server/sanitize";
import { conversationsWhere, sharedMeetings, visibleDocumentsWhere, type SharedMeeting, type Subject, type Viewer } from "./access";
import { maybeOwnedWhere, OPEN_ACTION, ownershipIn } from "./commitments";
import { getMilestones, scheduledMeetings } from "./milestones";
import { TIMELINE_EVENT_TYPES, type TimelineEventType } from "./model";

/**
 * The history with one person, read from the records themselves each time.
 * Nothing is copied: what was deleted, or is no longer open to the viewer,
 * is gone from here too. The cursor is the last item shown, so items at the
 * same instant are neither skipped nor repeated.
 */

export interface TimelineEvent {
  key: string;
  type: TimelineEventType;
  at: string;
  title: string;
  description: string;
  /** Where it lives, e.g. "Inbox" or the meeting's title. */
  source: string;
  href: string | null;
  /** Their organization at that time, when known. */
  organization: string | null;
  status: string | null;
}

export interface TimelineQuery {
  types?: TimelineEventType[];
  from?: Date | null;
  /** Exclusive. */
  to?: Date | null;
  cursor?: string | null;
  limit?: number;
}

export interface TimelinePage {
  events: TimelineEvent[];
  nextCursor: string | null;
}

const LOOKBACK_MS = 5 * 365 * 86_400_000;
/** Room for items that share the cursor's instant and were already shown. */
const SLACK = 30;

type Draft = Omit<TimelineEvent, "at" | "organization"> & { at: Date };

/** Past meetings with these addresses, from the calendar and from meetings without an event. */
export async function pastMeetings(viewer: Viewer, emails: string[], meetings: SharedMeeting[], from: Date, until: Date) {
  const events = await prisma.calendarEvent.findMany({
    where: {
      AND: [
        await visibleEventsWhere(viewer.id, viewer.email.toLowerCase()),
        { participants: { some: { emailAddress: { in: emails } } } },
        { OR: rangeWhere(from, until) },
      ],
      status: "confirmed",
    },
    include: { exceptions: true, meetingRecord: { select: { id: true } } },
    orderBy: { startUtc: "desc" },
    take: 500,
  });
  const recordOf = new Map(meetings.map((meeting) => [meeting.id, meeting]));
  const listed = new Set(events.map((event) => event.id));
  const fromCalendar = expandRows(events, events.flatMap((event) => event.exceptions), from, until)
    .filter((item) => item.startUtc >= from && item.startUtc <= until)
    .map((item) => {
      const record = item.row.meetingRecord ? recordOf.get(item.row.meetingRecord.id) : undefined;
      const recurring = item.row.recurrenceFreq !== null;
      return {
        key: `meeting:${item.row.id}:${item.occurrenceStartUtc.getTime()}`,
        at: item.startUtc,
        title: item.patch.title ?? item.row.title,
        purpose: record?.purpose ?? "",
        meetingId: record?.id ?? null,
        recurring,
        // A repeating event has one record; the calendar opens the exact date.
        href: record && !recurring ? `/meetings/${record.id}` : eventHref(item.row.id, item.occurrenceStartUtc),
        source: "Calendar",
      };
    });
  const others = meetings
    .filter((meeting) => meeting.status !== "cancelled" && !(meeting.calendarEventId && listed.has(meeting.calendarEventId)) && meeting.at >= from && meeting.at <= until)
    .map((meeting) => ({
      key: `meeting:${meeting.id}`,
      at: meeting.at,
      title: meeting.title,
      purpose: meeting.purpose,
      meetingId: meeting.id as string | null,
      recurring: meeting.series !== null,
      href: `/meetings/${meeting.id}`,
      source: "Meetings",
    }));
  return [...fromCalendar, ...others].sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * What was written and called directly between the two, one entry per day.
 * Only their direct conversation: groups and channels are about others, too.
 */
export async function directChats(viewer: Viewer, emails: string[], accountId: string | null, from: Date, until: Date, take: number): Promise<Draft[]> {
  const rows = await prisma.$queryRaw<{ conversationId: string; at: Date; messages: number; calls: number; messageId: string }[]>`
    SELECT m."conversationId", max(m."createdAt") AS "at",
      count(*) FILTER (WHERE m."kind" <> 'call')::int AS "messages", count(*) FILTER (WHERE m."kind" = 'call')::int AS "calls",
      (array_agg(m."id" ORDER BY m."seq"))[1] AS "messageId"
    FROM "ChatMessage" m
    JOIN "ChatConversation" c ON c."id" = m."conversationId" AND c."kind" = 'direct'
    JOIN "ChatMember" mine ON mine."conversationId" = c."id" AND mine."userId" = ${viewer.id}
    JOIN "ChatMember" other ON other."conversationId" = c."id" AND other."userId" <> mine."userId"
    JOIN "User" u ON u."id" = other."userId" AND (u."id" = ${accountId ?? "-"} OR lower(u."email") IN (${Prisma.join(emails.length ? emails.map((email) => email.toLowerCase()) : ["-"])}))
    WHERE m."deletedAt" IS NULL AND m."kind" IN ('text', 'voice', 'call') AND m."anchorSeq" > mine."historyFromSeq" AND m."createdAt" >= ${from} AND m."createdAt" <= ${until}
      AND ${readableSql(viewer.id)}
    GROUP BY m."conversationId", date_trunc('day', m."createdAt")
    ORDER BY "at" DESC LIMIT ${take}`;
  const count = (n: number, one: string) => (n === 0 ? null : `${n} ${one}${n === 1 ? "" : "s"}`);
  return rows.map((row) => ({
    key: `chat:${row.messageId}`,
    type: "chat",
    at: row.at,
    title: [count(row.messages, "message"), count(row.calls, "call")].filter(Boolean).join(", "),
    description: "",
    source: "Communicate",
    href: `/communicate/${row.conversationId}?message=${row.messageId}`,
    status: null,
  }));
}

export async function getRelationshipTimeline(viewer: Viewer, subject: Subject, query: TimelineQuery = {}): Promise<TimelinePage> {
  const { contact, emails } = subject;
  const limit = Math.min(Math.max(query.limit ?? 30, 1), 100);
  const wants = new Set<TimelineEventType>(query.types?.length ? query.types : TIMELINE_EVENT_TYPES);
  const now = new Date();
  const [cursorIso, cursorKey] = splitCursor(query.cursor);
  const from = query.from ?? new Date(now.getTime() - LOOKBACK_MS);
  // Inclusive upper end; the timeline is history, coming meetings are elsewhere.
  const until = new Date(Math.min(now.getTime(), query.to ? query.to.getTime() - 1 : Infinity, cursorIso ? cursorIso.getTime() : Infinity));
  if (until < from) return { events: [], nextCursor: null };
  const range = { gte: from, lte: until };
  const take = limit + SLACK + 1;

  const inMeetings = (["meeting", "decision", "action", "document"] as const).some((type) => wants.has(type));
  const meetings = inMeetings ? await sharedMeetings(viewer, emails) : [];
  const titleOf = new Map(meetings.map((meeting) => [meeting.id, meeting.title]));
  const ids = [...titleOf.keys()];
  const within = { meetingRecordId: { in: ids } };
  const none = Promise.resolve([]);

  const [threads, chats, past, decisions, documents, actions, notes, followUps, milestones, scheduled] = await Promise.all([
    wants.has("email")
      ? prisma.conversation.findMany({
          where: { ...conversationsWhere(viewer.id, emails), lastMessageAt: range },
          select: { id: true, subject: true, snippet: true, messageCount: true, lastMessageAt: true },
          orderBy: { lastMessageAt: "desc" },
          take,
        })
      : none,
    wants.has("chat") ? directChats(viewer, emails, subject.accountId ?? null, from, until, take) : none,
    wants.has("meeting") ? pastMeetings(viewer, emails, meetings, from, until) : none,
    wants.has("decision") && ids.length
      ? prisma.meetingDecision.findMany({ where: { ...within, status: "approved", decidedAt: range }, orderBy: { decidedAt: "desc" }, take })
      : none,
    wants.has("document") && ids.length
      ? prisma.meetingDocument.findMany({ where: { AND: [visibleDocumentsWhere(meetings), { createdAt: range }] }, orderBy: { createdAt: "desc" }, take })
      : none,
    wants.has("action") && ids.length
      ? ownershipIn(viewer, emails, meetings).then(async (ownership) => {
          const owned = maybeOwnedWhere(viewer, ownership.accounts) as object;
          const [open, done] = await Promise.all([
            prisma.meetingAction.findMany({ where: { AND: [within, owned], status: { in: OPEN_ACTION }, createdAt: range }, orderBy: { createdAt: "desc" }, take: take * 2 }),
            prisma.meetingAction.findMany({ where: { AND: [within, owned], status: "completed", completedAt: range }, orderBy: { completedAt: "desc" }, take: take * 2 }),
          ]);
          return [...open, ...done].filter((action) => ownership.ownerOf(action) !== null).map((action) => ({ ...action, mine: action.ownerId === viewer.id }));
        })
      : none,
    wants.has("note")
      ? prisma.contactNote.findMany({ where: { contactId: contact.id, authorId: viewer.id, createdAt: range }, orderBy: { createdAt: "desc" }, take })
      : none,
    wants.has("follow-up")
      ? prisma.followUp.findMany({
          where: {
            userId: viewer.id,
            contactId: contact.id,
            origin: { not: "ai-suggested" },
            OR: [{ status: "done", completedAt: range }, { status: { in: ["open", "snoozed"] }, createdAt: range }],
          },
          orderBy: { createdAt: "desc" },
          take: 500,
        })
      : none,
    wants.has("milestone") ? getMilestones(viewer, subject) : none,
    wants.has("meeting") ? scheduledMeetings(viewer, emails, now) : none,
  ]);

  const drafts: Draft[] = [
    ...threads.map((row): Draft => ({
      key: `email:${row.id}`,
      type: "email",
      at: row.lastMessageAt,
      title: row.subject || "(no subject)",
      description: row.snippet.slice(0, 200),
      source: row.messageCount > 1 ? `Inbox, ${row.messageCount} messages` : "Inbox",
      href: `/inbox?c=${row.id}`,
      status: null,
    })),
    ...chats,
    ...milestones,
    ...scheduled,
    ...past.map((row): Draft => ({ key: row.key, type: "meeting", at: row.at, title: row.title, description: row.purpose, source: row.source, href: row.href, status: null })),
    ...decisions.map((row): Draft => ({
      key: `decision:${row.id}`,
      type: "decision",
      at: row.decidedAt!,
      title: row.title,
      description: row.outcome || row.description,
      source: titleOf.get(row.meetingRecordId) ?? "Meeting",
      href: `/meetings/${row.meetingRecordId}?tab=decisions`,
      status: null,
    })),
    ...documents.map((row): Draft => ({
      key: `document:${row.id}`,
      type: "document",
      at: row.createdAt,
      title: row.name,
      description: row.uploaderName ? `Shared by ${row.uploaderName}` : "",
      source: titleOf.get(row.meetingRecordId) ?? "Meeting",
      href: `/meetings/${row.meetingRecordId}?tab=documents`,
      status: null,
    })),
    ...actions.map((row): Draft => ({
      key: `action:${row.id}`,
      type: "action",
      at: row.completedAt ?? row.createdAt,
      title: row.title,
      description: row.mine ? "Yours" : `${row.ownerName}'s`,
      source: titleOf.get(row.meetingRecordId) ?? "Meeting",
      href: `/meetings/${row.meetingRecordId}?tab=actions`,
      status: row.status,
    })),
    ...notes.map((row): Draft => ({
      key: `note:${row.id}`,
      type: "note",
      at: row.createdAt,
      title: "Your note",
      description: (row.format === "html" ? htmlToPlainText(row.body.replace(/<\/(p|li|h3)>/g, "$& ")) : row.body).slice(0, 200),
      source: row.visibility === "shared" ? "Shared note" : "Private note",
      href: `/people/${contact.id}`,
      status: null,
    })),
    ...followUps.map((row): Draft => ({
      key: `follow-up:${row.id}`,
      type: "follow-up",
      at: row.status === "done" ? (row.completedAt ?? row.createdAt) : row.createdAt,
      title: row.title,
      description: row.detail ?? "",
      source: "Follow-up",
      href: `/people/${contact.id}?tab=commitments`,
      status: row.status === "done" ? "completed" : "open",
    })),
  ];

  const ordered = drafts
    .filter((item) => item.at >= from && item.at <= until && !(cursorIso && item.at.getTime() === cursorIso.getTime() && item.key <= cursorKey))
    .sort((a, b) => b.at.getTime() - a.at.getTime() || (a.key < b.key ? -1 : 1));
  const page = ordered.slice(0, limit);
  const last = page.at(-1);
  return {
    events: page.map((item) => ({ ...item, at: item.at.toISOString(), organization: organizationAt(subject, item.at) })),
    nextCursor: ordered.length > limit && last ? `${last.at.toISOString()}|${last.key}` : null,
  };
}

function splitCursor(cursor: string | null | undefined): [Date | null, string] {
  if (!cursor) return [null, ""];
  const at = new Date(cursor.slice(0, cursor.indexOf("|")));
  return Number.isNaN(at.getTime()) ? [null, ""] : [at, cursor.slice(cursor.indexOf("|") + 1)];
}

/** Where they worked then. Without dates, only a single known organization is certain. */
export function organizationAt(subject: Subject, at: Date): string | null {
  const roles = subject.contact.affiliations;
  if (roles.length === 1 && !roles[0]!.startDate && !roles[0]!.endDate) return roles[0]!.organization.name;
  const dated = roles.filter((role) => (role.startDate || role.endDate) && (!role.startDate || role.startDate <= at) && (!role.endDate || role.endDate > at));
  return dated.length === 1 ? dated[0]!.organization.name : null;
}
