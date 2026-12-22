import { prisma } from "@/lib/server/db";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { accessibleMeetingIds } from "@/lib/server/ai/memory/retrieval";
import { normalizeEmail, type TimelineEventType } from "./model";

/**
 * Relationship timeline (Phase 8, Part 5).
 *
 * Built live from canonical sources — no denormalized event table. Sources:
 * inbox conversations, calendar events, meeting records (with their approved
 * decisions, actions and shared documents), contact notes and explicit
 * follow-up records. Every source keeps enforcing its own permissions: own
 * data by userId, meetings by the access ladder. A deleted or revoked source
 * simply stops appearing.
 */

export interface TimelineEvent {
  key: string;
  type: TimelineEventType;
  at: string;
  title: string;
  description: string;
  /** Where the event came from, e.g. "Inbox" / "Northwind Renewal Review". */
  sourceLabel: string;
  sourceType: TimelineEventType;
  sourceId: string;
  href: string | null;
  organization: string | null;
  status?: string;
}

export interface TimelineQuery {
  types?: TimelineEventType[];
  from?: Date | null;
  to?: Date | null;
  before?: string | null; // ISO date cursor (exclusive)
  limit?: number;
}

export interface TimelinePage {
  events: TimelineEvent[];
  nextCursor: string | null;
  hasMore: boolean;
  availableTypes: { type: TimelineEventType; count: number }[];
}

const PAGE_SIZE = 30;
const SOURCE_LABELS: Record<TimelineEventType, string> = {
  email: "Inbox",
  meeting: "Meetings",
  event: "Calendar",
  decision: "Meetings",
  action: "Meetings",
  document: "Meetings",
  note: "People",
  "follow-up": "People",
};

export async function getRelationshipTimeline(
  user: { id: string; email: string },
  contactId: string,
  query: TimelineQuery = {},
): Promise<TimelinePage | null> {
  const contact = await prisma.contact.findFirst({
    where: { id: contactId, userId: user.id },
    include: {
      identities: { where: { kind: "email" }, select: { value: true } },
      affiliations: { include: { organization: { select: { name: true } } } },
    },
  });
  if (!contact) return null;

  const emails = [normalizeEmail(contact.emailAddress), ...contact.identities.map((i) => i.value)];
  const primaryOrg =
    contact.affiliations.find((a) => a.endDate === null && a.isPrimary)?.organization.name ??
    contact.affiliations[0]?.organization.name ??
    contact.organization ??
    null;

  const types = new Set(query.types?.length ? query.types : (Object.keys(SOURCE_LABELS) as TimelineEventType[]));
  const limit = Math.min(query.limit ?? PAGE_SIZE, 100);
  const from = query.from;
  const to = query.to ?? null;
  // The cursor is a date; fetch generously then trim after merging sources.
  const before = query.before ? new Date(query.before) : null;
  const upperBound = before && (!to || before < to) ? before : to;

  const events: TimelineEvent[] = [];
  const pushEvent = (
    type: TimelineEventType,
    at: Date,
    title: string,
    description: string,
    sourceId: string,
    href: string | null,
    status?: string,
    organizationOverride?: string | null,
  ) => {
    if (!types.has(type)) return;
    if (from && at < from) return;
    if (upperBound && at >= upperBound) return;
    events.push({
      key: `${type}:${at.getTime()}:${sourceId}`,
      type,
      at: at.toISOString(),
      title,
      description,
      sourceLabel: SOURCE_LABELS[type],
      sourceType: type,
      sourceId,
      href,
      organization: organizationOverride ?? primaryOrg,
      status,
    });
  };

  // 1. Inbox conversations (one event per thread, at last message time).
  if (types.has("email")) {
    const conversations = await prisma.conversation.findMany({
      where: {
        userId: user.id,
        lastMessageAt: { gte: from ?? new Date(0), ...(upperBound ? { lt: upperBound } : {}) },
        messages: { some: { participants: { some: { emailAddress: { in: emails } } } } },
      },
      orderBy: { lastMessageAt: "desc" },
      take: 120,
    });
    for (const c of conversations) {
      pushEvent(
        "email",
        c.lastMessageAt,
        c.subject || "(no subject)",
        `${c.senderName} · ${c.messageCount} message${c.messageCount === 1 ? "" : "s"} · ${c.snippet.slice(0, 160)}`,
        c.id,
        `/inbox?c=${c.id}`,
      );
    }
  }

  // 2. Calendar events (own events with this contact as participant).
  if (types.has("event")) {
    const participations = await prisma.eventParticipant.findMany({
      where: {
        OR: [{ contactId: contact.id }, { emailAddress: { in: emails } }],
        event: {
          ...ownedEventsWhere(user.id),
          deletedAt: null,
          startUtc: { gte: from ?? new Date(0), ...(upperBound ? { lt: upperBound } : {}) },
        },
      },
      include: { event: { select: { id: true, title: true, startUtc: true, description: true, status: true, meetingRecord: { select: { id: true } } } } },
      orderBy: { event: { startUtc: "desc" } },
      take: 120,
    });
    const seen = new Set<string>();
    for (const p of participations) {
      if (seen.has(p.event.id)) continue;
      seen.add(p.event.id);
      pushEvent(
        "event",
        p.event.startUtc,
        p.event.title,
        p.event.description?.slice(0, 200) ?? "Calendar event",
        p.event.id,
        p.event.meetingRecord?.id ? `/meetings/${p.event.meetingRecord.id}` : `/calendar`,
        p.event.status,
      );
    }
  }

  // 3. Meetings + their decisions / actions / documents.
  const meetingTypes = (["meeting", "decision", "action", "document"] as TimelineEventType[]).filter((t) => types.has(t));
  if (meetingTypes.length) {
    const scope = await accessibleMeetingIds(user);
    const allIds = [...scope.ownIds, ...scope.foreign.keys()];
    if (allIds.length) {
      const records = await prisma.meetingRecord.findMany({
        where: {
          id: { in: allIds },
          OR: [
            { calendarEvent: { participants: { some: { emailAddress: { in: emails } } } } },
            { invitations: { some: { email: { in: emails } } } },
          ],
        },
        select: { id: true, title: true, status: true, scheduledStartUtc: true, updatedAt: true },
        take: 80,
      });
      const roomMatches = await prisma.meetingParticipant.findMany({
        where: {
          meetingRoom: { meetingRecordId: { in: allIds } },
          userId: { not: null },
          user: { email: { in: emails } },
        },
        select: { meetingRoom: { select: { meetingRecordId: true } } },
        take: 80,
      });
      const meetingIds = [...new Set([...records.map((r) => r.id), ...roomMatches.map((r) => r.meetingRoom.meetingRecordId)])];
      const recordById = new Map(records.map((r) => [r.id, r]));
      for (const roomMatch of roomMatches) {
        if (!recordById.has(roomMatch.meetingRoom.meetingRecordId)) {
          const rec = await prisma.meetingRecord.findUnique({
            where: { id: roomMatch.meetingRoom.meetingRecordId },
            select: { id: true, title: true, status: true, scheduledStartUtc: true, updatedAt: true },
          });
          if (rec) recordById.set(rec.id, rec);
        }
      }

      for (const record of recordById.values()) {
        const at = record.scheduledStartUtc ?? record.updatedAt;
        if (types.has("meeting")) {
          pushEvent("meeting", at, record.title, `Meeting — ${record.status}`, record.id, `/meetings/${record.id}`, record.status);
        }
      }

      if (meetingIds.length) {
        if (types.has("decision")) {
          const decisions = await prisma.meetingDecision.findMany({
            where: { meetingRecordId: { in: meetingIds }, status: "approved", decidedAt: { not: null } },
            orderBy: { decidedAt: "desc" },
            take: 60,
          });
          for (const d of decisions) {
            const meeting = recordById.get(d.meetingRecordId);
            pushEvent(
              "decision",
              d.decidedAt!,
              d.title,
              `${d.outcome || d.description || "Decision confirmed"} — in ${meeting?.title ?? "meeting"}`,
              d.id,
              d.meetingRecordId ? `/meetings/${d.meetingRecordId}?tab=decisions` : null,
              d.status,
            );
          }
        }
        if (types.has("action")) {
          const actions = await prisma.meetingAction.findMany({
            where: {
              meetingRecordId: { in: meetingIds },
              OR: [{ ownerName: { equals: contact.name } }, { ownerName: { in: emails } }],
            },
            orderBy: [{ updatedAt: "desc" }],
            take: 60,
          });
          for (const a of actions) {
            const meeting = recordById.get(a.meetingRecordId);
            pushEvent(
              "action",
              a.updatedAt,
              a.title,
              `${a.ownerName || "Unassigned"}${a.dueAt ? ` · due ${a.dueAt.toISOString().slice(0, 10)}` : ""} — in ${meeting?.title ?? "meeting"}`,
              a.id,
              a.meetingRecordId ? `/meetings/${a.meetingRecordId}?tab=actions` : null,
              a.status,
            );
          }
        }
        if (types.has("document")) {
          const documents = await prisma.meetingDocument.findMany({
            where: { meetingRecordId: { in: meetingIds } },
            orderBy: { createdAt: "desc" },
            take: 40,
          });
          for (const doc of documents) {
            const meeting = recordById.get(doc.meetingRecordId);
            pushEvent(
              "document",
              doc.createdAt,
              doc.name,
              `Shared in ${meeting?.title ?? "meeting"}${doc.uploaderName ? ` by ${doc.uploaderName}` : ""}`,
              doc.id,
              doc.meetingRecordId ? `/meetings/${doc.meetingRecordId}?tab=documents` : null,
            );
          }
        }
      }
    }
  }

  // 4. Contact notes (the user's own explicit records about this person).
  if (types.has("note")) {
    const notes = await prisma.contactNote.findMany({
      where: {
        contactId: contact.id,
        updatedAt: { gte: from ?? new Date(0), ...(upperBound ? { lt: upperBound } : {}) },
      },
      orderBy: { updatedAt: "desc" },
      take: 40,
    });
    for (const n of notes) {
      pushEvent(
        "note",
        n.updatedAt,
        n.pinned ? "Pinned note" : "Note",
        n.body.slice(0, 200),
        n.id,
        `/people/${contact.id}?tab=context`,
        n.visibility,
      );
    }
  }

  // 5. Explicit follow-up records linked to this contact.
  if (types.has("follow-up")) {
    const followUps = await prisma.followUp.findMany({
      where: {
        userId: user.id,
        contactId: contact.id,
        updatedAt: { gte: from ?? new Date(0), ...(upperBound ? { lt: upperBound } : {}) },
      },
      orderBy: { updatedAt: "desc" },
      take: 40,
    });
    for (const f of followUps) {
      pushEvent(
        "follow-up",
        f.updatedAt,
        f.title,
        `${f.status === "done" ? "Completed" : f.status === "dismissed" ? "Dismissed" : "Open"}${f.dueAt ? ` · due ${f.dueAt.toISOString().slice(0, 10)}` : ""}`,
        f.id,
        `/people/${contact.id}?tab=commitments`,
        f.status,
      );
    }
  }

  events.sort((a, b) => b.at.localeCompare(a.at) || a.key.localeCompare(b.key));
  const page = events.slice(0, limit);
  const hasMore = events.length > limit;
  const nextCursor = hasMore ? page[page.length - 1]!.at : null;

  return {
    events: page,
    nextCursor,
    hasMore,
    availableTypes: countTypes(events),
  };
}

function countTypes(events: TimelineEvent[]): { type: TimelineEventType; count: number }[] {
  const counts = new Map<TimelineEventType, number>();
  for (const e of events) counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  return [...counts.entries()]
    .map(([type, count]) => ({ type, count }))
    .sort((a, b) => b.count - a.count);
}
