/**
 * Retrieval — permission-aware hybrid search over Connected Memory.
 *
 * Design (documented in docs/phase6-architecture.md):
 *  - Structured queries answer exact canonical questions (meetings in a date
 *    range, overdue actions, decisions by status). They go straight to the
 *    authoritative tables, always scoped to the user's accessible meetings.
 *  - Lexical search scores indexed AiMemoryDoc rows (BM25-lite; no embeddings
 *    exist on this provider, so nothing is presented as "vector search").
 *  - Every hit is re-checked against live access rules at query time, so
 *    revoked invitations / removed participants disappear immediately.
 *
 * All functions take the session user and never trust request payloads for
 * authorization.
 */

import { getOrgPolicy } from "@/lib/server/settings/org-policy";
import { provenAddress } from "@/lib/server/address-proof";
import { prisma } from "@/lib/server/db";
import { organizedMeetingsWhere } from "@/lib/server/tenant";
import { isActiveOrganizer } from "@/lib/server/tenant";
import type { ForeignMeetingAccess, MemorySourceType } from "./sources";
import { getAccessibleForeignMeetings } from "./sources";

export interface SourceHit {
  sourceType: MemorySourceType;
  sourceId: string;
  meetingRecordId: string | null;
  title: string;
  excerpt: string;
  dateIso: string | null;
  score: number;
  via: "structured" | "lexical";
  url: string;
  meta: Record<string, unknown>;
}

export interface SearchOptions {
  query: string;
  sourceTypes?: MemorySourceType[];
  meetingRecordId?: string;
  dateFrom?: Date;
  dateTo?: Date;
  limit?: number;
}

/* ─── Temporal parsing (user timezone aware) ───────────────────────────────── */

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

export interface TemporalHint {
  from: Date;
  to: Date;
  label: string;
}

function dayStart(now: Date, timeZone: string, dayOffset: number): Date {
  const target = new Date(now);
  target.setUTCDate(target.getUTCDate() + dayOffset);
  // Local midnight in the user's zone, expressed as a UTC instant:
  const fmt = new Intl.DateTimeFormat("en-CA", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  });
  const ymd = fmt.format(target); // YYYY-MM-DD (en-CA)
  // Find the UTC instant whose local date is `ymd` at 00:00 — solve by probing.
  let guess = new Date(`${ymd}T00:00:00Z`);
  for (let i = 0; i < 3; i++) {
    const localYmd = fmt.format(guess);
    if (localYmd === ymd) {
      const shifted = new Date(guess.getTime() - 12 * 3600_000);
      if (fmt.format(shifted) === ymd) guess = shifted; // zones past +12
      break;
    }
    const diff = new Date(`${ymd}T00:00:00Z`).getTime() - new Date(`${localYmd}T00:00:00Z`).getTime();
    guess = new Date(guess.getTime() + diff);
  }
  return guess;
}

export function parseTemporalHints(
  question: string,
  timeZone: string = "UTC",
  now: Date = new Date(),
): TemporalHint | null {
  const q = question.toLowerCase();
  const tz = timeZone || "UTC";

  const days = (n: number) => {
    const from = dayStart(now, tz, n);
    return { from, to: new Date(from.getTime() + 86_400_000) };
  };
  const weekRange = (weekOffset: number) => {
    // Weeks start Monday.
    const jsDay = new Date(now.toLocaleString("en-US", { timeZone: tz })).getDay();
    const daysSinceMonday = (jsDay + 6) % 7;
    const from = dayStart(now, tz, weekOffset * 7 - daysSinceMonday);
    return { from, to: new Date(from.getTime() + 7 * 86_400_000) };
  };
  const monthRange = (monthOffset: number) => {
    const localNow = new Date(now.toLocaleString("en-US", { timeZone: tz }));
    const year = localNow.getFullYear();
    const month = localNow.getMonth() + monthOffset;
    const fromLocal = new Date(Date.UTC(year, month, 1));
    const toLocal = new Date(Date.UTC(year, month + 1, 1));
    const from = dayStart(new Date(fromLocal.getTime() + 36 * 3600_000), tz, 0);
    const to = dayStart(new Date(toLocal.getTime() + 36 * 3600_000), tz, 0);
    return { from, to };
  };

  if (/\b(today|this day)\b/.test(q)) return { label: "today", ...days(0) };
  if (/\btomorrow\b/.test(q)) return { label: "tomorrow", ...days(1) };
  if (/\byesterday\b/.test(q)) return { label: "yesterday", ...days(-1) };
  if (/\bthis week\b/.test(q)) return { label: "this week", ...weekRange(0) };
  if (/\bnext week\b/.test(q)) return { label: "next week", ...weekRange(1) };
  if (/\blast week\b/.test(q)) return { label: "last week", ...weekRange(-1) };
  if (/\bthis month\b/.test(q)) return { label: "this month", ...monthRange(0) };
  if (/\bnext month\b/.test(q)) return { label: "next month", ...monthRange(1) };
  if (/\blast month\b/.test(q)) return { label: "last month", ...monthRange(-1) };

  // "next Tuesday" / "on Friday" / "Tuesday" (upcoming)
  const weekdayMatch = q.match(/\b(?:next|on|this)?\s*(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/);
  if (weekdayMatch && weekdayMatch[1]) {
    const target = WEEKDAYS.indexOf(weekdayMatch[1]);
    const localNow = new Date(now.toLocaleString("en-US", { timeZone: tz }));
    const currentDay = localNow.getDay();
    let delta = (target - currentDay + 7) % 7;
    if (delta === 0) delta = 7;
    if (/next/.test(weekdayMatch[0])) delta = delta <= 7 ? delta + 7 : delta;
    return { label: weekdayMatch[1], ...days(delta) };
  }

  // "in 3 days" / "in two weeks"
  const inMatch = q.match(/\bin\s+(\d+|one|two|three|four|five|six|seven|ten)\s+(day|week|month)s?\b/);
  if (inMatch && inMatch[1] && inMatch[2]) {
    const wordNums: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, ten: 10 };
    const n = wordNums[inMatch[1]] ?? Number.parseInt(inMatch[1], 10);
    if (inMatch[2] === "day") return { label: inMatch[0], ...days(n) };
    if (inMatch[2] === "week") return { label: inMatch[0], ...weekRange(n) };
    return { label: inMatch[0], ...monthRange(n) };
  }

  return null;
}

/* ─── Lexical scoring ──────────────────────────────────────────────────────── */

const STOPWORDS = new Set([
  "the", "a", "an", "of", "to", "in", "on", "for", "and", "or", "is", "are", "was", "were",
  "did", "do", "does", "what", "which", "who", "whom", "when", "where", "why", "how", "i",
  "me", "my", "we", "our", "you", "your", "it", "its", "this", "that", "these", "those",
  "with", "about", "from", "at", "by", "be", "been", "have", "has", "had", "will", "would",
  "can", "could", "should", "shall", "do", "get", "got", "any", "all", "there", "their",
]);

export function tokenize(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

const TYPE_WEIGHT: Record<string, number> = {
  decision: 1.25,
  action: 1.2,
  event: 1.15,
  meeting: 1.1,
  message: 1.0,
  contact: 1.0,
  agendaItem: 1.0,
  poll: 0.95,
  question: 0.95,
  parking: 0.9,
  note: 0.9,
  outcome: 0.9,
  document: 0.85,
  transcript: 0.7,
};

function typeWeight(sourceType: string): number {
  return TYPE_WEIGHT[sourceType] ?? 1;
}

function dateFieldFor(sourceType: string): string | null {
  switch (sourceType) {
    case "meeting": return "scheduledStartUtc";
    case "event": return "startUtc";
    case "decision": return "decidedAt";
    case "action": return "dueAt";
    case "message": return "sentAt";
    default: return null;
  }
}

/* ─── Accessible meeting scope ─────────────────────────────────────────────── */

/** All meeting ids the user may currently see (own + accessible foreign). */
export async function accessibleMeetingIds(user: { id: string; email: string }): Promise<{
  ownIds: string[];
  foreign: Map<string, ForeignMeetingAccess>;
}> {
  const own = await prisma.meetingRecord.findMany({
    where: organizedMeetingsWhere(user.id),
    select: { id: true },
    take: 300,
    orderBy: { updatedAt: "desc" },
  });
  const foreign = await getAccessibleForeignMeetings(user.id, user.email);
  return { ownIds: own.map((m) => m.id), foreign };
}

/* ─── Structured canonical queries ─────────────────────────────────────────── */

function urlFor(sourceType: string, meta: Record<string, unknown>, meetingRecordId: string | null): string {
  if (meetingRecordId) return `/meetings/${meetingRecordId}`;
  if (sourceType === "message" && typeof meta.conversationId === "string") return `/inbox`;
  if (sourceType === "event") return `/calendar`;
  if (sourceType === "contact") return `/people`;
  return "/memory";
}

function hitFromRow(row: {
  sourceType: string; sourceId: string; meetingRecordId: string | null;
  title: string; excerpt: string; metaJson: string;
}, via: "structured" | "lexical", score: number): SourceHit {
  let meta: Record<string, unknown> = {};
  try {
    meta = JSON.parse(row.metaJson);
  } catch {
    meta = {};
  }
  const dateField = dateFieldFor(row.sourceType);
  const dateIso = dateField ? (meta[dateField] as string | undefined) ?? null : null;
  return {
    sourceType: row.sourceType as MemorySourceType,
    sourceId: row.sourceId,
    meetingRecordId: row.meetingRecordId,
    title: row.title,
    excerpt: row.excerpt,
    dateIso,
    score,
    via,
    url: urlFor(row.sourceType, meta, row.meetingRecordId),
    meta,
  };
}

async function structuredQueries(
  user: { id: string; email: string; name: string },
  question: string,
  temporal: TemporalHint | null,
  scope: { ownIds: string[]; foreign: Map<string, ForeignMeetingAccess> },
): Promise<SourceHit[]> {
  const q = question.toLowerCase();
  const hits: SourceHit[] = [];
  const allIds = [...scope.ownIds, ...scope.foreign.keys()];
  if (allIds.length === 0) return hits;

  const wantsMeetings = /\b(meeting|meetings|call|calls|schedule)\b/.test(q);
  const wantsOverdue = /\boverdue\b|\blate\b|\bpast due\b/.test(q);
  const wantsMyActions = /\b(my|mine|me|i)\b.*\b(commitment|commitments|owe|action|actions|to-?do|task|tasks|follow-?ups?)\b/.test(q)
    || /\bcommitments?\b/.test(q);
  const mentionsDecisions = /\b(decisions?|decide|decided|deciding)\b/.test(q);
  const decisionStatus =
    /\b(approve|approved|approval)\b/.test(q) && mentionsDecisions ? "approved"
    : /\breject(ed|s)?\b/.test(q) && mentionsDecisions ? "rejected"
    : /\b(propose|proposed|proposal)\b/.test(q) && mentionsDecisions ? "proposed"
    : /\bpending\b/.test(q) && mentionsDecisions ? "pending-approval"
    : mentionsDecisions ? "approved"
    : null;
  const wantsOpenQuestions = /\bopen question|unresolved|unanswered\b/.test(q);

  // Meetings in a temporal range ("meetings tomorrow").
  if (wantsMeetings && temporal) {
    const rows = await prisma.meetingRecord.findMany({
      where: {
        id: { in: allIds },
        status: { not: "cancelled" },
        scheduledStartUtc: { gte: temporal.from, lt: temporal.to },
      },
      orderBy: { scheduledStartUtc: "asc" },
      take: 20,
    });
    for (const m of rows) {
      hits.push(
        hitFromRow({
          sourceType: "meeting", sourceId: m.id, meetingRecordId: m.id,
          title: m.title, excerpt: m.purpose || `${m.meetingKind} meeting`,
          metaJson: JSON.stringify({
            status: m.status, kind: m.meetingKind,
            scheduledStartUtc: m.scheduledStartUtc?.toISOString() ?? null,
          }),
        }, "structured", 20),
      );
    }
  }

  // Overdue actions.
  if (wantsOverdue || (wantsMyActions && /\boverdue|late\b/.test(q))) {
    const rows = await prisma.meetingAction.findMany({
      where: {
        meetingRecordId: { in: allIds },
        status: { in: ["proposed", "assigned", "accepted", "blocked"] },
        dueAt: { lt: new Date() },
        ...(scope.ownIds.length === 0 ? {} : {}),
      },
      orderBy: { dueAt: "asc" },
      take: 25,
    });
    for (const a of rows) {
      if (!actionVisible(a, scope)) continue;
      hits.push(
        hitFromRow({
          sourceType: "action", sourceId: a.id, meetingRecordId: a.meetingRecordId,
          title: a.title, excerpt: a.description || `${a.status} — ${a.ownerName || "unassigned"}`,
          metaJson: JSON.stringify({ status: a.status, ownerName: a.ownerName, dueAt: a.dueAt?.toISOString() ?? null, visibility: a.visibility }),
        }, "structured", 20),
      );
    }
  }

  // My commitments (actions owned by me, not done).
  if (wantsMyActions) {
    const rows = await prisma.meetingAction.findMany({
      where: {
        meetingRecordId: { in: allIds },
        status: { in: ["proposed", "assigned", "accepted", "blocked"] },
        OR: [{ ownerId: user.id }, { ownerName: user.name }],
      },
      orderBy: [{ dueAt: "asc" }, { updatedAt: "desc" }],
      take: 25,
    });
    for (const a of rows) {
      if (!actionVisible(a, scope)) continue;
      hits.push(
        hitFromRow({
          sourceType: "action", sourceId: a.id, meetingRecordId: a.meetingRecordId,
          title: a.title, excerpt: a.description || `${a.status} — ${a.ownerName || "unassigned"}`,
          metaJson: JSON.stringify({ status: a.status, ownerName: a.ownerName, dueAt: a.dueAt?.toISOString() ?? null, visibility: a.visibility }),
        }, "structured", 20),
      );
    }
  }

  // Decisions by status.
  if (decisionStatus) {
    const status = decisionStatus;
    const rows = await prisma.meetingDecision.findMany({
      where: { meetingRecordId: { in: allIds }, status },
      orderBy: { updatedAt: "desc" },
      take: 25,
    });
    for (const d of rows) {
      if (!itemVisible(d.meetingRecordId, d.visibility, scope)) continue;
      hits.push(
        hitFromRow({
          sourceType: "decision", sourceId: d.id, meetingRecordId: d.meetingRecordId,
          title: d.title, excerpt: d.description || `${d.status} decision`,
          metaJson: JSON.stringify({ status: d.status, ownerName: d.ownerName, decidedAt: d.decidedAt?.toISOString() ?? null, visibility: d.visibility }),
        }, "structured", 20),
      );
    }
  }

  // Open questions.
  if (wantsOpenQuestions) {
    const rows = await prisma.meetingQuestion.findMany({
      where: { meetingRecordId: { in: allIds }, status: "open" },
      orderBy: { createdAt: "desc" },
      take: 15,
    });
    for (const row of rows) {
      hits.push(
        hitFromRow({
          sourceType: "question", sourceId: row.id, meetingRecordId: row.meetingRecordId,
          title: row.text.slice(0, 80), excerpt: row.text,
          metaJson: JSON.stringify({ status: row.status, authorName: row.authorName }),
        }, "structured", 20),
      );
    }
  }

  return hits;
}

function itemVisible(
  meetingRecordId: string,
  visibility: string,
  scope: { ownIds: string[]; foreign: Map<string, ForeignMeetingAccess> },
): boolean {
  if (scope.ownIds.includes(meetingRecordId)) return true;
  const acc = scope.foreign.get(meetingRecordId);
  if (!acc) return false;
  if (visibility === "internal") return acc.isMember;
  return true;
}

function actionVisible(
  action: { meetingRecordId: string; visibility: string },
  scope: { ownIds: string[]; foreign: Map<string, ForeignMeetingAccess> },
): boolean {
  return itemVisible(action.meetingRecordId, action.visibility, scope);
}

/* ─── Retrieval-time access re-check (defense in depth) ────────────────────── */

/**
 * Re-checks that the user can STILL read a hit's source. The index is scoped
 * to the user, but shared-meeting access can be revoked at any time — this
 * check hides those rows immediately, before any indexing job catches up.
 */
async function recheckHit(
  hit: SourceHit,
  user: { id: string; email: string; name: string },
): Promise<boolean> {
  if (!hit.meetingRecordId) return true; // own inbox/calendar/contact content
  const record = await prisma.meetingRecord.findUnique({
    where: { id: hit.meetingRecordId },
    select: { userId: true, organizationId: true },
  });
  if (!record) return false;
  // An organization that switched AI off keeps its meetings out, wherever the question is asked.
  if (!(await getOrgPolicy(record.organizationId)).aiEnabled) return false;
  if (await isActiveOrganizer(user.id, record)) return true;

  // Foreign meeting: participant row (not removed) or live invitation.
  const participant = await prisma.meetingParticipant.findFirst({
    where: { meetingRoom: { meetingRecordId: hit.meetingRecordId }, userId: user.id, removedAt: null },
    select: { role: true, userId: true },
  });
  const email = participant ? null : await provenAddress(user.email);
  const invitation = !email
    ? null
    : await prisma.meetingInvitation.findFirst({
        where: { meetingRecordId: hit.meetingRecordId, email, status: { in: ["pending", "accepted"] } },
      });
  if (!participant && !invitation) return false;

  const isMember = !!participant?.userId || !!invitation;
  const isHostRole = participant?.role === "host" || participant?.role === "cohost";

  switch (hit.sourceType) {
    case "decision":
    case "action":
    case "question":
      if (hit.meta.visibility === "internal" && !isMember) return false;
      return true;
    case "note":
      if (hit.meta.visibility === "private" && hit.meta.ownerId !== user.id) return false;
      return true;
    case "document":
      if (hit.meta.accessLevel === "hosts" && !isHostRole) return false;
      return true;
    case "transcript":
      // Same rule as the transcript API: participant or organizer only.
      return !!participant;
    default:
      return true;
  }
}

/* ─── Hybrid search ────────────────────────────────────────────────────────── */

export async function hybridSearch(
  user: { id: string; email: string; name: string },
  options: SearchOptions,
): Promise<SourceHit[]> {
  const limit = options.limit ?? 8;
  const scope = await accessibleMeetingIds(user);

  // 1) Structured canonical queries first — exact facts beat fuzzy matches.
  const temporal =
    options.dateFrom && options.dateTo
      ? { from: options.dateFrom, to: options.dateTo, label: "range" }
      : parseTemporalHints(options.query);
  const structured = await structuredQueries(user, options.query, temporal, scope);

  // 2) Lexical search over the index.
  const terms = tokenize(options.query);
  const candidates = await prisma.aiMemoryDoc.findMany({
    where: {
      ownerId: user.id,
      status: "ok",
      ...(options.sourceTypes?.length ? { sourceType: { in: options.sourceTypes } } : {}),
      ...(options.meetingRecordId ? { meetingRecordId: options.meetingRecordId } : {}),
    },
    orderBy: { indexedAt: "desc" },
    take: 3000,
  });

  const docFreq = new Map<string, number>();
  for (const doc of candidates) {
    const haystack = `${doc.title} ${doc.searchText}`;
    for (const term of new Set(terms)) {
      if (haystack.includes(term)) docFreq.set(term, (docFreq.get(term) ?? 0) + 1);
    }
  }
  const N = Math.max(1, candidates.length);

  const phrase = options.query.toLowerCase().trim();
  const lexical: SourceHit[] = [];
  for (const doc of candidates) {
    let score = 0;
    let matched = 0;
    for (const term of terms) {
      const tfTitle = countOccurrences(doc.title.toLowerCase(), term);
      const tfText = countOccurrences(doc.searchText, term);
      if (tfTitle + tfText === 0) continue;
      matched++;
      const idf = Math.log(1 + N / (1 + (docFreq.get(term) ?? 0)));
      score += (tfTitle * 3 + tfText * 1) * idf;
    }
    if (matched === 0) continue;
    if (phrase.length > 2 && doc.title.toLowerCase().includes(phrase)) score += 8;
    score *= typeWeight(doc.sourceType);
    // Gentle recency taper (recent context is usually more relevant).
    const ageDays = (Date.now() - doc.sourceUpdatedAt.getTime()) / 86_400_000;
    score *= 1 + 0.15 * Math.exp(-ageDays / 30);
    // Temporal filter when the source carries a date.
    const dateField = dateFieldFor(doc.sourceType);
    if (temporal && dateField) {
      const meta = safeJson(doc.metaJson);
      const dateIso = meta[dateField] as string | undefined;
      if (dateIso) {
        const t = Date.parse(dateIso);
        if (Number.isFinite(t) && (t < temporal.from.getTime() || t >= temporal.to.getTime())) {
          continue;
        }
      }
    }
    lexical.push(hitFromRow(doc, "lexical", score));
  }

  // 3) Merge, dedup (structured wins), cap, then re-check access per hit.
  const byKey = new Map<string, SourceHit>();
  for (const hit of [...structured, ...lexical.sort((a, b) => b.score - a.score)]) {
    const key = `${hit.sourceType}:${hit.sourceId}`;
    if (!byKey.has(key)) byKey.set(key, hit);
  }
  const merged = [...byKey.values()].sort((a, b) => b.score - a.score).slice(0, Math.max(limit, 12));

  const verified: SourceHit[] = [];
  for (const hit of merged) {
    if (await recheckHit(hit, user)) verified.push(hit);
    if (verified.length >= limit) break;
  }
  return verified;
}

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = haystack.indexOf(needle);
  while (idx !== -1) {
    count++;
    idx = haystack.indexOf(needle, idx + needle.length);
  }
  return count;
}

function safeJson(text: string): Record<string, unknown> {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}
