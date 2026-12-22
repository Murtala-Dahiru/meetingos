/**
 * Memory sources — the canonical enumeration of everything one user is
 * authorized to index into their Connected Memory.
 *
 * This is the ONLY place that decides what may enter a user's index, and it
 * mirrors the existing authorization surfaces exactly (workspace access
 * ladder for meetings, ownership for inbox/calendar/contacts):
 *
 *  Own content (always indexed):
 *   - own meetings + their workspace items (agenda, decisions, actions, notes
 *     shared + own private, documents, transcripts, polls, questions,
 *     parking lot, outcome)
 *   - own inbox conversations (per message, bounded to the recent window)
 *   - own calendar events, own contacts
 *
 *  Shared content (indexed per-user only while access actually holds):
 *   - meetings where the user is an admitted participant (not removed) or an
 *     accepted/pending invitee: open decisions/actions (internal items only
 *     when they are a member participant or invitee, not a guest), shared
 *     notes + their own private notes, documents at "participants" level
 *     ("hosts" level only for host/cohost), transcripts only with an
 *     admitted participant row — same rule as the transcript API.
 *
 *  Retrieval re-checks access per hit at query time (defense in depth), so a
 *  revoked invitation or a removed participant hides content immediately,
 *  before the next indexing job runs.
 */

import { createHash } from "node:crypto";
import { ownedEventsWhere } from "@/lib/server/tenant";
import { organizedMeetingsWhere } from "@/lib/server/tenant";
import { isActiveOrganizer } from "@/lib/server/tenant";
import { prisma } from "@/lib/server/db";

export type MemorySourceType =
  | "meeting"
  | "agenda-item"
  | "decision"
  | "action"
  | "note"
  | "document"
  | "transcript"
  | "message"
  | "event"
  | "contact"
  | "poll"
  | "question"
  | "parking"
  | "outcome";

export interface SourceDoc {
  sourceType: MemorySourceType;
  sourceId: string;
  meetingRecordId: string | null;
  title: string;
  excerpt: string;
  searchText: string;
  meta: Record<string, unknown>;
  sourceUpdatedAt: Date;
  contentHash: string;
}

const MESSAGE_WINDOW = 400;
const EVENT_WINDOW = 400;

function hashDoc(parts: (string | null | undefined)[], searchText: string): string {
  return createHash("sha1").update(parts.join("|") + "||" + searchText).digest("hex").slice(0, 24);
}

function norm(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function excerptOf(text: string, max = 260): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > max ? clean.slice(0, max - 1) + "…" : clean;
}

function iso(date: Date | null | undefined): string | null {
  return date ? date.toISOString() : null;
}

/** Access profile for a foreign meeting (not owned by the indexing user). */
export interface ForeignMeetingAccess {
  meetingRecordId: string;
  isMember: boolean; // member participant or invitee → canSeeInternal
  isHostRole: boolean; // host/cohost participant → host-level documents
  hasParticipantRow: boolean; // required for transcripts
}

async function accessibleForeignMeetings(
  userId: string,
  email: string | null,
): Promise<Map<string, ForeignMeetingAccess>> {
  const map = new Map<string, ForeignMeetingAccess>();

  const participants = await prisma.meetingParticipant.findMany({
    where: { userId, removedAt: null, meetingRoom: { meetingRecord: { userId: { not: userId } } } },
    select: {
      role: true,
      meetingRoom: { select: { meetingRecordId: true } },
    },
  });
  for (const p of participants) {
    const id = p.meetingRoom.meetingRecordId;
    const prev = map.get(id);
    map.set(id, {
      meetingRecordId: id,
      isMember: true,
      isHostRole: (prev?.isHostRole ?? false) || p.role === "host" || p.role === "cohost",
      hasParticipantRow: true,
    });
  }

  if (email) {
    const invitations = await prisma.meetingInvitation.findMany({
      where: { email, status: { in: ["pending", "accepted"] } },
      select: { meetingRecordId: true },
    });
    for (const inv of invitations) {
      const prev = map.get(inv.meetingRecordId);
      if (!prev) {
        // Invitee preparing before joining: participant-level, no transcript.
        map.set(inv.meetingRecordId, {
          meetingRecordId: inv.meetingRecordId,
          isMember: true,
          isHostRole: false,
          hasParticipantRow: false,
        });
      }
    }
  }
  return map;
}

/** Public wrapper: meeting ids the user can currently access (not their own). */
export function getAccessibleForeignMeetings(
  userId: string,
  email: string | null,
): Promise<Map<string, ForeignMeetingAccess>> {
  return accessibleForeignMeetings(userId, email);
}

/* ─── Meeting-scoped extractors ───────────────────────────────────────────── */

type MeetingRow = {
  id: string;
  title: string;
  purpose: string;
  status: string;
  meetingKind: string;
  scheduledStartUtc: Date | null;
  updatedAt: Date;
  userId: string;
  room: { id: string; participants: { name: string; userId: string | null; role: string }[] } | null;
};

function meetingDoc(m: MeetingRow, seriesLabel: string | null): SourceDoc {
  const participants = m.room?.participants.map((p) => p.name) ?? [];
  const text = [
    m.title,
    m.purpose,
    `status: ${m.status}`,
    `kind: ${m.meetingKind}`,
    m.scheduledStartUtc ? `scheduled: ${m.scheduledStartUtc.toISOString()}` : null,
    seriesLabel,
    participants.length ? `participants: ${participants.join(", ")}` : null,
  ]
    .filter(Boolean)
    .join("\n");
  return {
    sourceType: "meeting",
    sourceId: m.id,
    meetingRecordId: m.id,
    title: m.title,
    excerpt: excerptOf(m.purpose || `${m.meetingKind} meeting (${m.status})`),
    searchText: norm(text),
    meta: {
      status: m.status,
      kind: m.meetingKind,
      scheduledStartUtc: iso(m.scheduledStartUtc),
      series: seriesLabel,
      participants,
      ownerUserId: m.userId,
    },
    sourceUpdatedAt: m.updatedAt,
    contentHash: hashDoc([m.id, m.title, m.purpose, m.status, m.meetingKind, iso(m.scheduledStartUtc), seriesLabel, participants.join(",")], text),
  };
}

interface MeetingItemAccess {
  includeInternal: boolean;
  hostDocuments: boolean;
  transcriptAllowed: boolean;
}

async function meetingItemsFor(
  meetingIds: string[],
  accessFor: (meetingId: string) => MeetingItemAccess,
): Promise<SourceDoc[]> {
  if (meetingIds.length === 0) return [];
  const docs: SourceDoc[] = [];

  const [agenda, decisions, actions, polls, questions, parking, outcomes] = await Promise.all([
    prisma.meetingAgendaItem.findMany({ where: { meetingRecordId: { in: meetingIds } } }),
    prisma.meetingDecision.findMany({ where: { meetingRecordId: { in: meetingIds } } }),
    prisma.meetingAction.findMany({ where: { meetingRecordId: { in: meetingIds } } }),
    prisma.meetingPoll.findMany({ where: { meetingRecordId: { in: meetingIds } } }),
    prisma.meetingQuestion.findMany({ where: { meetingRecordId: { in: meetingIds } } }),
    prisma.meetingParkingItem.findMany({ where: { meetingRecordId: { in: meetingIds } } }),
    prisma.meetingOutcome.findMany({ where: { meetingRecordId: { in: meetingIds } } }),
  ]);

  for (const a of agenda) {
    const text = [a.title, a.description, a.presenterName, a.status, a.priority, a.notes]
      .filter(Boolean)
      .join("\n");
    docs.push({
      sourceType: "agenda-item",
      sourceId: a.id,
      meetingRecordId: a.meetingRecordId,
      title: `Agenda: ${a.title}`,
      excerpt: excerptOf(a.description || a.title),
      searchText: norm(text),
      meta: { status: a.status, priority: a.priority, presenter: a.presenterName, ownerUserId: null },
      sourceUpdatedAt: a.updatedAt,
      contentHash: hashDoc([a.id, text], text),
    });
  }

  for (const d of decisions) {
    const acc = accessFor(d.meetingRecordId);
    if (d.visibility === "internal" && !acc.includeInternal) continue;
    const text = [
      `decision: ${d.title}`,
      d.description,
      `status: ${d.status}`,
      d.ownerName ? `owner: ${d.ownerName}` : null,
      d.proposedByName ? `proposed by: ${d.proposedByName}` : null,
      d.rationale,
      d.outcome,
    ]
      .filter(Boolean)
      .join("\n");
    docs.push({
      sourceType: "decision",
      sourceId: d.id,
      meetingRecordId: d.meetingRecordId,
      title: d.title,
      excerpt: excerptOf(d.description || `${d.status} decision`),
      searchText: norm(text),
      meta: {
        status: d.status,
        ownerName: d.ownerName,
        decidedAt: iso(d.decidedAt),
        visibility: d.visibility,
        requiresApproval: d.requiresApproval,
        ownerUserId: null,
      },
      sourceUpdatedAt: d.updatedAt,
      contentHash: hashDoc([d.id, text, d.status], text),
    });
  }

  for (const a of actions) {
    const acc = accessFor(a.meetingRecordId);
    if (a.visibility === "internal" && !acc.includeInternal) continue;
    const text = [
      `action: ${a.title}`,
      a.description,
      `status: ${a.status}`,
      `owner: ${a.ownerName || "unassigned"}`,
      a.dueAt ? `due: ${a.dueAt.toISOString()}` : null,
      a.priority !== "normal" ? `priority: ${a.priority}` : null,
      a.source === "assistant" ? "proposed by assistant" : null,
    ]
      .filter(Boolean)
      .join("\n");
    docs.push({
      sourceType: "action",
      sourceId: a.id,
      meetingRecordId: a.meetingRecordId,
      title: a.title,
      excerpt: excerptOf(a.description || `${a.status} action${a.ownerName ? ` — ${a.ownerName}` : ""}`),
      searchText: norm(text),
      meta: {
        status: a.status,
        ownerName: a.ownerName,
        ownerId: a.ownerId,
        dueAt: iso(a.dueAt),
        priority: a.priority,
        source: a.source,
        ownerUserId: null,
      },
      sourceUpdatedAt: a.updatedAt,
      contentHash: hashDoc([a.id, text, a.status], text),
    });
  }

  for (const p of polls) {
    const options = safeParse(p.optionsJson) as { label?: string }[];
    const text = [`poll: ${p.question}`, `status: ${p.status}`, options.map((o) => o.label).filter(Boolean).join(", ")]
      .filter(Boolean)
      .join("\n");
    docs.push({
      sourceType: "poll",
      sourceId: p.id,
      meetingRecordId: p.meetingRecordId,
      title: `Poll: ${p.question}`,
      excerpt: excerptOf(p.question),
      searchText: norm(text),
      meta: { status: p.status, createdByName: p.createdByName, ownerUserId: null },
      sourceUpdatedAt: p.updatedAt,
      contentHash: hashDoc([p.id, text], text),
    });
  }

  for (const q of questions) {
    const acc = accessFor(q.meetingRecordId);
    if (!acc.includeInternal && q.status !== "open") continue;
    docs.push({
      sourceType: "question",
      sourceId: q.id,
      meetingRecordId: q.meetingRecordId,
      title: excerptOf(q.text, 80) || "Question",
      excerpt: excerptOf(q.text),
      searchText: norm([q.text, `by ${q.authorName}`, q.status].join("\n")),
      meta: { status: q.status, authorName: q.authorName, ownerUserId: null },
      sourceUpdatedAt: q.createdAt,
      contentHash: hashDoc([q.id, q.text, q.status], q.text),
    });
  }

  for (const p of parking) {
    docs.push({
      sourceType: "parking",
      sourceId: p.id,
      meetingRecordId: p.meetingRecordId,
      title: excerptOf(p.text, 80) || "Parked item",
      excerpt: excerptOf(p.text),
      searchText: norm([p.text, `parking lot`, p.status, p.raisedByName].join("\n")),
      meta: { status: p.status, raisedByName: p.raisedByName, ownerUserId: null },
      sourceUpdatedAt: p.updatedAt,
      contentHash: hashDoc([p.id, p.text, p.status], p.text),
    });
  }

  for (const o of outcomes) {
    if (!o.summary) continue;
    docs.push({
      sourceType: "outcome",
      sourceId: o.meetingRecordId,
      meetingRecordId: o.meetingRecordId,
      title: "Meeting outcome summary",
      excerpt: excerptOf(o.summary),
      searchText: norm(o.summary),
      meta: { followUpStatus: o.followUpStatus, ownerUserId: null },
      sourceUpdatedAt: o.updatedAt,
      contentHash: hashDoc([o.id, o.summary], o.summary),
    });
  }

  return docs;
}

async function noteDocs(meetingIds: string[], userId: string): Promise<SourceDoc[]> {
  if (meetingIds.length === 0) return [];
  const docs: SourceDoc[] = [];
  const noteDocsRows = await prisma.meetingNoteDoc.findMany({
    where: {
      meetingRecordId: { in: meetingIds },
      OR: [{ visibility: "shared" }, { visibility: "private", ownerId: userId }],
    },
    include: { blocks: { where: { deletedAt: null }, orderBy: { position: "asc" } } },
  });
  for (const doc of noteDocsRows) {
    const text = doc.blocks.map((b) => b.text).filter(Boolean).join("\n");
    if (!text.trim()) continue;
    docs.push({
      sourceType: "note",
      sourceId: doc.id,
      meetingRecordId: doc.meetingRecordId,
      title: `${doc.visibility === "private" ? "Private notes" : "Shared notes"} — ${doc.category}`,
      excerpt: excerptOf(text),
      searchText: norm(text),
      meta: {
        visibility: doc.visibility,
        category: doc.category,
        ownerId: doc.ownerId,
        ownerUserId: null,
      },
      sourceUpdatedAt: doc.updatedAt,
      contentHash: hashDoc([doc.id, text], text),
    });
  }
  return docs;
}

async function documentDocs(meetingIds: string[], hostLevelFor: (m: string) => boolean): Promise<SourceDoc[]> {
  if (meetingIds.length === 0) return [];
  const docs: SourceDoc[] = [];
  const rows = await prisma.meetingDocument.findMany({ where: { meetingRecordId: { in: meetingIds } } });
  for (const d of rows) {
    if (d.accessLevel === "hosts" && !hostLevelFor(d.meetingRecordId)) continue;
    docs.push({
      sourceType: "document",
      sourceId: d.id,
      meetingRecordId: d.meetingRecordId,
      title: d.name,
      excerpt: excerptOf(`${d.kind === "link" ? "Link" : "File"}${d.mimeType ? ` (${d.mimeType})` : ""}${d.uploaderName ? ` — shared by ${d.uploaderName}` : ""}`),
      searchText: norm([d.name, d.kind, d.uploaderName, d.url].filter(Boolean).join("\n")),
      meta: { kind: d.kind, mimeType: d.mimeType, uploaderName: d.uploaderName, accessLevel: d.accessLevel, ownerUserId: null },
      sourceUpdatedAt: d.updatedAt,
      contentHash: hashDoc([d.id, d.name, d.kind, d.accessLevel], d.name),
    });
  }
  return docs;
}

async function transcriptDocs(meetingIds: string[], allowedFor: (m: string) => boolean): Promise<SourceDoc[]> {
  const eligible = meetingIds.filter(allowedFor);
  if (eligible.length === 0) return [];
  const docs: SourceDoc[] = [];
  const rooms = await prisma.meetingRoom.findMany({
    where: { meetingRecordId: { in: eligible } },
    select: { meetingRecordId: true, transcripts: { orderBy: { offsetMs: "desc" }, take: 1 } },
  });
  for (const room of rooms) {
    const latest = room.transcripts[0];
    if (!latest) continue;
    const rows = await prisma.meetingTranscript.findMany({
      where: { meetingRoomId: latest.meetingRoomId },
      orderBy: { offsetMs: "asc" },
    });
    if (rows.length === 0) continue;
    const text = rows.map((t) => t.text).join(" ");
    docs.push({
      sourceType: "transcript",
      sourceId: room.meetingRecordId,
      meetingRecordId: room.meetingRecordId,
      title: "Meeting transcript",
      excerpt: excerptOf(text),
      searchText: norm(text),
      // Transcripts are plain ASR text — no speaker attribution is claimed.
      meta: { segments: rows.length, ownerUserId: null },
      sourceUpdatedAt: latest.createdAt,
      contentHash: hashDoc([room.meetingRecordId, String(rows.length), String(latest.createdAt.getTime())], text.slice(0, 2000)),
    });
  }
  return docs;
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return [];
  }
}

/* ─── Per-user enumeration ────────────────────────────────────────────────── */

export async function enumerateUserSources(user: { id: string; email: string }): Promise<SourceDoc[]> {
  const docs: SourceDoc[] = [];

  // 1) Own meetings + their items.
  const ownMeetings = await prisma.meetingRecord.findMany({
    where: organizedMeetingsWhere(user.id),
    include: { room: { select: { id: true, participants: { select: { name: true, userId: true, role: true } } } }, series: { select: { title: true } } },
    orderBy: { updatedAt: "desc" },
    take: 200,
  });
  for (const m of ownMeetings) {
    docs.push(meetingDoc(m as unknown as MeetingRow, m.series?.title ?? null));
  }
  const ownIds = ownMeetings.map((m) => m.id);
  const ownAccess = () => ({ includeInternal: true, hostDocuments: true, transcriptAllowed: true });
  docs.push(...(await meetingItemsFor(ownIds, ownAccess)));
  docs.push(...(await noteDocs(ownIds, user.id)));
  docs.push(...(await documentDocs(ownIds, () => true)));
  docs.push(...(await transcriptDocs(ownIds, () => true)));

  // 2) Foreign meetings the user can access (participant or invitee).
  const foreign = await accessibleForeignMeetings(user.id, user.email);
  const foreignIds = [...foreign.keys()];
  if (foreignIds.length > 0) {
    const foreignMeetings = await prisma.meetingRecord.findMany({
      where: { id: { in: foreignIds } },
      include: { room: { select: { id: true, participants: { select: { name: true, userId: true, role: true } } } }, series: { select: { title: true } } },
    });
    for (const m of foreignMeetings) {
      docs.push(meetingDoc(m as unknown as MeetingRow, m.series?.title ?? null));
    }
    const accessFor = (mid: string): MeetingItemAccess => {
      const acc = foreign.get(mid)!;
      return { includeInternal: acc.isMember, hostDocuments: acc.isHostRole, transcriptAllowed: acc.hasParticipantRow };
    };
    docs.push(...(await meetingItemsFor(foreignIds, accessFor)));
    docs.push(...(await noteDocs(foreignIds, user.id)));
    docs.push(...(await documentDocs(foreignIds, (mid) => foreign.get(mid)?.isHostRole ?? false)));
    docs.push(...(await transcriptDocs(foreignIds, (mid) => foreign.get(mid)?.hasParticipantRow ?? false)));
  }

  // 3) Inbox messages (own), bounded to the recent window.
  const messages = await prisma.message.findMany({
    where: { conversation: { userId: user.id } },
    orderBy: { sentAt: "desc" },
    take: MESSAGE_WINDOW,
    include: {
      conversation: { select: { id: true, subject: true } },
      participants: { where: { role: "from" }, take: 1, select: { name: true } },
    },
  });
  for (const msg of messages) {
    const body = typeof msg.bodyPlain === "string" ? msg.bodyPlain : "";
    const senderName = msg.participants[0]?.name ?? "Unknown sender";
    const text = [msg.conversation.subject, senderName, body].filter(Boolean).join("\n");
    docs.push({
      sourceType: "message",
      sourceId: msg.id,
      meetingRecordId: null,
      title: msg.conversation.subject || "(no subject)",
      excerpt: excerptOf(body),
      searchText: norm(text),
      meta: {
        conversationId: msg.conversation.id,
        senderName,
        sentAt: iso(msg.sentAt),
        ownerUserId: user.id,
      },
      sourceUpdatedAt: msg.sentAt,
      contentHash: hashDoc([msg.id, body.slice(0, 500)], text.slice(0, 1000)),
    });
  }

  // 4) Calendar events (own), bounded recent window.
  const since = new Date(Date.now() - 1000 * 60 * 60 * 24 * 365 * 2);
  const events = await prisma.calendarEvent.findMany({
    where: { ...ownedEventsWhere(user.id), deletedAt: null, startUtc: { gte: since } },
    orderBy: { startUtc: "desc" },
    take: EVENT_WINDOW,
    include: { participants: { select: { name: true, emailAddress: true } } },
  });
  for (const ev of events) {
    const text = [
      `event: ${ev.title}`,
      ev.description,
      `when: ${ev.startUtc.toISOString()}`,
      ev.location ? `where: ${ev.location}` : null,
      ev.participants.length ? `with: ${ev.participants.map((p) => p.name || p.emailAddress).join(", ")}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    docs.push({
      sourceType: "event",
      sourceId: ev.id,
      meetingRecordId: null,
      title: ev.title,
      excerpt: excerptOf(ev.description || ev.title),
      searchText: norm(text),
      meta: { startUtc: iso(ev.startUtc), endUtc: iso(ev.endUtc), location: ev.location, ownerUserId: user.id },
      sourceUpdatedAt: ev.updatedAt,
      contentHash: hashDoc([ev.id, ev.title, iso(ev.startUtc), ev.location ?? "", ev.description ?? ""], text),
    });
  }

  // 5) Contacts (own).
  const contacts = await prisma.contact.findMany({ where: { userId: user.id }, take: 400 });
  for (const c of contacts) {
    const text = [c.name, c.emailAddress, c.organization, c.title, c.notes, c.isStarred ? "starred contact" : null]
      .filter(Boolean)
      .join("\n");
    docs.push({
      sourceType: "contact",
      sourceId: c.id,
      meetingRecordId: null,
      title: c.name,
      excerpt: excerptOf([c.title, c.organization].filter(Boolean).join(" — ") || c.emailAddress),
      searchText: norm(text),
      meta: { email: c.emailAddress, organization: c.organization, title: c.title, ownerUserId: user.id },
      sourceUpdatedAt: c.updatedAt,
      contentHash: hashDoc([c.id, c.name, c.organization ?? "", c.notes ?? ""], text),
    });
  }

  return docs;
}

/** Scope: sources of exactly one meeting, for one user (post-meeting reindex). */
export async function enumerateMeetingSourcesForUser(
  user: { id: string; email: string },
  meetingRecordId: string,
): Promise<SourceDoc[]> {
  const record = await prisma.meetingRecord.findUnique({
    where: { id: meetingRecordId },
    include: { room: { select: { id: true, participants: { select: { name: true, userId: true, role: true } } } }, series: { select: { title: true } } },
  });
  if (!record) return [];

  if (await isActiveOrganizer(user.id, record)) {
    const docs = [meetingDoc(record as unknown as MeetingRow, record.series?.title ?? null)];
    docs.push(...(await meetingItemsFor([meetingRecordId], () => ({ includeInternal: true, hostDocuments: true, transcriptAllowed: true }))));
    docs.push(...(await noteDocs([meetingRecordId], user.id)));
    docs.push(...(await documentDocs([meetingRecordId], () => true)));
    docs.push(...(await transcriptDocs([meetingRecordId], () => true)));
    return docs;
  }

  const foreign = await accessibleForeignMeetings(user.id, user.email);
  const acc = foreign.get(meetingRecordId);
  if (!acc) return [];
  const docs = [meetingDoc(record as unknown as MeetingRow, record.series?.title ?? null)];
  docs.push(...(await meetingItemsFor([meetingRecordId], () => ({ includeInternal: acc.isMember, hostDocuments: acc.isHostRole, transcriptAllowed: acc.hasParticipantRow }))));
  docs.push(...(await noteDocs([meetingRecordId], user.id)));
  docs.push(...(await documentDocs([meetingRecordId], () => acc.isHostRole)));
  docs.push(...(await transcriptDocs([meetingRecordId], () => acc.hasParticipantRow)));
  return docs;
}
